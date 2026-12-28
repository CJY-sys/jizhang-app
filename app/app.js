(function () {
  // 主逻辑：状态、周期、聊天、账本、统计、设置、备份、AI 接口
  const LS_KEY = 'ledgerApp.v1';
  const MAX_NOTE_CHARS = 500; // 备注长度上限：录入 / AI / 导入 / 规范化统一使用
  const clipNote = (v) => { const s = String(v ?? ''); return s.length > MAX_NOTE_CHARS ? s.slice(0, MAX_NOTE_CHARS) : s; };
  const THEMES = [
    { id: 'yellow', name: '暖黄', color: '#F7D95E' }, { id: 'mint', name: '薄荷绿', color: '#A8D8B9' },
    { id: 'blue', name: '雾霾蓝', color: '#A9C6E8' }, { id: 'pink', name: '樱粉', color: '#F5C6D6' },
    { id: 'milk', name: '奶茶棕', color: '#E3C9A8' }, { id: 'mono', name: '极简黑白', color: '#E8E8E8' }
  ];
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const pad = (n) => String(n).padStart(2, '0');
  const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayStr = () => fmtDate(new Date());
  const roundMoney = (n) => { const v = Number(n); return Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0; };
  const money = (n) => roundMoney(n).toFixed(2);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let state = load();
  normalizeState();
  const ui = { view: 'chat', cycleStart: null, flowSearch: '', quick: { mode: 'cats', type: 'expense', categoryId: null }, statsRange: 'month', statsMetric: 'expense', statsCycleIdx: 0, statsWeekOffset: 0, statsYear: new Date().getFullYear(), pendingImages: [], imageNoSave: false };
  function resetUiForDataChange() {
    ui.cycleStart = null; ui.flowSearch = ''; ui.quick = { mode: 'cats', type: 'expense', categoryId: null };
    ui.statsRange = 'month'; ui.statsMetric = 'expense'; ui.statsCycleIdx = 0; ui.statsWeekOffset = 0; ui.statsYear = new Date().getFullYear();
    ui.pendingImages = []; ui.imageNoSave = false;
    if (typeof resetSttForDataChange === 'function') resetSttForDataChange();
  }

  function defaultState() {
    return {
      records: [], hiddenCycles: [], ledgers: [], learned: {},
      customCats: [], catKeywords: {},
      piggy: { total: 0, settled: {}, logs: [] },
      settings: { resetDay: 1, cycleAnchor: null, theme: 'yellow', mode: 'system', darkStart: '22:00', darkEnd: '07:00', hideBalance: false, tipDismissed: null, initialBalance: 0, swipeThreshold: 80, snapPercent: 22, vibrationStrength: 100, progressMode: 'used', statsExcludeTransfer: false, ai: { enabled: false, baseUrl: '', apiKey: '', model: '' } },
      chat: [{ id: uid(), role: 'bot', text: '开始记账吧～\n直接发：午饭 15、打车 18.5、工资 8000\n左滑看账本，再左滑看储蓄罐。' }],
      lastAction: null
    };
  }
  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && typeof s === 'object' && !Array.isArray(s)) return s;
      }
    } catch (e) { }
    return defaultState();
  }
  // localStorage 写满时先清理较早的聊天记录重试；流水/设置绝不自动丢
  let saveFailureNotified = false;
  function save() {
    const write = () => localStorage.setItem(LS_KEY, JSON.stringify(state));
    try { write(); saveFailureNotified = false; return true; }
    catch (e) {
      const quota = e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
      if (quota && Array.isArray(state.chat) && state.chat.length > 20) {
        const original = state.chat;
        let chat = original.slice();
        while (chat.length > 20) {
          chat = chat.slice(Math.max(1, Math.ceil(chat.length * 0.25)));
          state.chat = chat;
          try {
            write();
            saveFailureNotified = false;
            toast('本地存储空间不足，已清理较早的聊天记录；账本流水未受影响');
            gcChatImages();
            setTimeout(() => { try { renderChat(); } catch (e3) { } }, 0); // 让界面与已裁剪的聊天记录保持一致
            return true;
          } catch (e2) { /* 继续压缩聊天记录再试 */ }
        }
        state.chat = original;
      }
      if (!saveFailureNotified) { saveFailureNotified = true; toast('保存失败：本地存储空间不足，请先导出备份并清理数据'); }
      return false;
    }
  }
  // 统一规范化：旧数据兼容、导入校验、缺字段补默认值、非法值修正（启动/导入/清空后都调用）
  // 返回 { droppedRecords } 供导入提示用；不会抛异常。
  function normalizeState() {
    const report = { droppedRecords: 0 };
    if (!state || typeof state !== 'object' || Array.isArray(state)) state = defaultState();
    const defaults = defaultState();
    const rawSettings = state.settings && typeof state.settings === 'object' && !Array.isArray(state.settings) ? state.settings : {};
    const num = (v, d, min, max) => { const n = Number(v); if (!Number.isFinite(n)) return d; return Math.min(max, Math.max(min, n)); };

    // ---- 设置（深合并 ai，旧备份缺字段也能开） ----
    const s = Object.assign({}, defaults.settings, rawSettings);
    s.resetDay = Math.round(num(s.resetDay, 1, 1, 28));
    s.cycleAnchor = Parser.isValidDate(s.cycleAnchor) ? s.cycleAnchor : null;
    s.theme = THEMES.some(t => t.id === s.theme) ? s.theme : 'yellow';
    s.mode = ['system', 'light', 'dark', 'scheduled'].includes(s.mode) ? s.mode : 'system';
    const validTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
    s.darkStart = validTime(s.darkStart) ? s.darkStart : '22:00';
    s.darkEnd = validTime(s.darkEnd) ? s.darkEnd : '07:00';
    s.hideBalance = !!s.hideBalance;
    s.tipDismissed = s.tipDismissed === null || s.tipDismissed === undefined ? null : String(s.tipDismissed);
    s.initialBalance = roundMoney(num(s.initialBalance, 0, 0, 1e12));
    s.swipeThreshold = num(s.swipeThreshold, 80, 20, 200);
    s.snapPercent = Math.round(num(s.snapPercent, 22, 10, 100));
    s.vibrationStrength = Math.round(num(s.vibrationStrength, 100, 0, 200));
    s.progressMode = s.progressMode === 'remain' ? 'remain' : 'used';
    s.ledgerWarned = s.ledgerWarned && typeof s.ledgerWarned === 'object' && !Array.isArray(s.ledgerWarned) ? s.ledgerWarned : {};
    s.streakTipDate = Parser.isValidDate(s.streakTipDate) ? s.streakTipDate : null;
    s.statsExcludeTransfer = !!s.statsExcludeTransfer;
    const rawAi = rawSettings.ai && typeof rawSettings.ai === 'object' && !Array.isArray(rawSettings.ai) ? rawSettings.ai : {};
    s.ai = {
      enabled: !!rawAi.enabled,
      baseUrl: String(rawAi.baseUrl ?? '').trim().replace(/\/+$/, ''),
      apiKey: String(rawAi.apiKey ?? '').trim(),
      model: String(rawAi.model ?? '').trim()
    };
    // STT 已改为内置配置（app/src/08a-stt-builtin.js），用户设置里不再保存任何 STT 接口/密钥；旧数据里的 stt 字段丢弃
    delete s.stt;
    state.settings = s;

    // ---- 自建大类：ID 安全化、名称长度/重名、图标与颜色白名单 ----
    const idMap = {};
    const usedCatIds = new Set(BUILTIN_CATEGORIES.map(c => c.id).concat([UNCATEGORIZED.id]));
    const seenNames = new Set(BUILTIN_CATEGORIES.map(c => c.name));
    const allowedIcons = ['text'].concat(Object.keys(ICONS).filter(k => !['income', 'wallet', 'more', 'piggy'].includes(k)), CAT_ICON_IMAGES.filter(k => k !== 'dots'));
    const customCats = [];
    for (const raw of Array.isArray(state.customCats) ? state.customCats : []) {
      if (!raw || typeof raw !== 'object') continue;
      let name = String(raw.name ?? '').replace(/[<>&"']/g, '').replace(/\s+/g, ' ').trim();
      name = [...name].slice(0, 6).join('');
      if (!name || seenNames.has(name)) continue;
      let id = typeof raw.id === 'string' ? raw.id.trim() : '';
      if (BUILTIN_MAP[id] || id === UNCATEGORIZED.id) continue; // 不允许冒充内置大类/未分类
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || usedCatIds.has(id)) id = uid();
      if (usedCatIds.has(id)) continue;
      usedCatIds.add(id); seenNames.add(name);
      const icon = raw.icon === 'text' || allowedIcons.includes(raw.icon) ? raw.icon : 'text';
      const color = /^#[0-9A-Fa-f]{6}$/.test(String(raw.color || '')) ? String(raw.color) : '#B8B0A2';
      const preset = PRESET_CATEGORIES.some(p => p.key === raw.preset) ? raw.preset : null;
      customCats.push({ id, name, icon, color, preset });
      if (typeof raw.id === 'string' && raw.id !== id) idMap[raw.id] = id;
    }
    state.customCats = customCats;
    rebuildCategories(state.customCats);

    // ---- 语料库 ----
    const rawKeywords = state.catKeywords && typeof state.catKeywords === 'object' && !Array.isArray(state.catKeywords) ? state.catKeywords : {};
    const catKeywords = {};
    for (const [rawCid, words] of Object.entries(rawKeywords)) {
      const cid = idMap[rawCid] || rawCid;
      const c = CATEGORY_MAP[cid];
      if (!c || c.system) continue;
      const list = parseWords((Array.isArray(words) ? words : []).join(','), c.name).slice(0, 300);
      if (list.length) catKeywords[cid] = list;
    }
    state.catKeywords = catKeywords;

    // ---- 子账本：每类最多一个；旧 keywords 并入语料库后清空 ----
    const ledgers = [], ledgerIds = new Set(), ledgerCats = new Set();
    for (const raw of Array.isArray(state.ledgers) ? state.ledgers : []) {
      if (!raw || typeof raw !== 'object') continue;
      const cid = idMap[raw.categoryId] || raw.categoryId;
      const c = CATEGORY_MAP[cid];
      if (!c || c.system || ledgerCats.has(cid)) continue;
      const old = Array.isArray(raw.keywords) ? raw.keywords.map(String) : [];
      if (old.length) {
        const list = state.catKeywords[cid] || (state.catKeywords[cid] = []);
        for (const w of parseWords(old.join(','), c.name)) if (!list.includes(w) && list.length < 300) list.push(w);
      }
      let id = typeof raw.id === 'string' && raw.id ? raw.id : uid();
      if (ledgerIds.has(id)) id = uid();
      ledgerIds.add(id); ledgerCats.add(cid);
      const ledger = { id, categoryId: cid, budget: roundMoney(num(raw.budget, 0, 0, 1e12)), keywords: [] };
      if (typeof raw.name === 'string' && raw.name.trim()) ledger.name = [...raw.name.trim()].slice(0, 20).join('');
      ledgers.push(ledger);
    }
    state.ledgers = ledgers;

    // ---- 流水：金额有限正数、日期真实合法、分类/账本关系重新归位 ----
    const records = [], recordIds = new Set();
    for (const raw of Array.isArray(state.records) ? state.records : []) {
      if (!raw || typeof raw !== 'object') { report.droppedRecords++; continue; }
      const rawAmt = Number(raw.amount);
      const amount = roundMoney(rawAmt);
      if (!Number.isFinite(rawAmt) || !Number.isFinite(amount) || amount <= 0) { report.droppedRecords++; continue; }
      if (!Parser.isValidDate(raw.date)) { report.droppedRecords++; continue; }
      const type = raw.type === 'income' ? 'income' : 'expense';
      let id = typeof raw.id === 'string' && raw.id ? raw.id : uid();
      if (recordIds.has(id)) id = uid();
      recordIds.add(id);
      const note = typeof raw.note === 'string' ? clipNote(raw.note) : '';
      const transfer = isTransfer(raw);
      let categoryId = null, ledgerId = null;
      if (type === 'expense' && !transfer) {
        let cid = typeof raw.categoryId === 'string' ? (idMap[raw.categoryId] || raw.categoryId) : UNCATEGORIZED.id;
        if (!CATEGORY_MAP[cid]) cid = UNCATEGORIZED.id;
        categoryId = cid;
        const ledger = cid !== UNCATEGORIZED.id ? ledgerOf(cid) : null;
        ledgerId = ledger ? ledger.id : null;
      }
      const incomeCat = type === 'income' ? (INCOME_CAT_NAMES.includes(raw.incomeCat) ? raw.incomeCat : matchIncomeCat(note)) : null;
      const r = { id, type, amount, categoryId, ledgerId, note, date: raw.date, createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(), incomeCat };
      if (transfer) r.transfer = true;
      records.push(r);
    }
    state.records = records;
    // 已删除的周期（只存合法日期起点，去重；旧备份缺字段按空处理）
    const hiddenCycles = [];
    for (const k of Array.isArray(state.hiddenCycles) ? state.hiddenCycles : []) {
      if (typeof k === 'string' && Parser.isValidDate(k) && !hiddenCycles.includes(k)) hiddenCycles.push(k);
    }
    state.hiddenCycles = hiddenCycles;

    // ---- 学习词 ----
    const rawLearned = state.learned && typeof state.learned === 'object' && !Array.isArray(state.learned) ? state.learned : {};
    const learned = {};
    for (const [rawCid, words] of Object.entries(rawLearned)) {
      const cid = idMap[rawCid] || rawCid;
      const c = CATEGORY_MAP[cid];
      if (!c || c.system) continue;
      const list = parseWords((Array.isArray(words) ? words : []).join(','), c.name).slice(0, 300);
      if (list.length) learned[cid] = list;
    }
    state.learned = learned;

    // ---- 储蓄罐：手动存取日志是事实，自动结转日志由 settlePiggy 每次重算 ----
    const rawPiggy = state.piggy && typeof state.piggy === 'object' && !Array.isArray(state.piggy) ? state.piggy : {};
    const rawLogs = Array.isArray(rawPiggy.logs) ? rawPiggy.logs : [];
    const logs = [];
    for (const x of rawLogs) {
      if (!x || typeof x !== 'object' || !['in', 'external', 'out'].includes(x.type)) continue;
      let amount = roundMoney(Number(x.amount));
      if (!Number.isFinite(amount) || amount === 0) continue;
      amount = x.type === 'out' ? -Math.abs(amount) : Math.abs(amount);
      logs.push({ amount, at: Number.isFinite(Number(x.at)) ? Number(x.at) : Date.now(), type: x.type });
    }
    // 极老数据没有任何日志时，若还没有流水可推导，保留原余额为“已有存款”
    if (!rawLogs.length && state.records.length === 0) {
      const t = roundMoney(Number(rawPiggy.total));
      if (Number.isFinite(t) && t !== 0) logs.push({ amount: t, at: Date.now(), type: 'external', legacy: true });
    }
    const settled = {};
    if (rawPiggy.settled && typeof rawPiggy.settled === 'object') {
      for (const [k, v] of Object.entries(rawPiggy.settled)) if (Parser.isValidDate(k) && Number.isFinite(Number(v))) settled[k] = roundMoney(Number(v));
    }
    state.piggy = { total: Number.isFinite(Number(rawPiggy.total)) ? roundMoney(Number(rawPiggy.total)) : 0, settled, logs };

    // ---- 聊天：最多 300 条，只保留渲染需要的字段 ----
    const rawChat = Array.isArray(state.chat) ? state.chat : defaults.chat;
    const chat = [];
    for (const m of rawChat.slice(-300)) {
      if (!m || typeof m !== 'object') continue;
      const id = typeof m.id === 'string' && m.id ? m.id : uid();
      const role = m.role === 'user' ? 'user' : 'bot';
      const text = String(m.text ?? '');
      const images = Array.isArray(m.images) ? m.images.filter(x => typeof x === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.test(x)) : null;
      const imageIds = Array.isArray(m.imageIds) ? m.imageIds.filter(x => typeof x === 'string' && x) : null;
      const actions = Array.isArray(m.actions) ? m.actions.filter(a => a && typeof a === 'object' && typeof a.action === 'string' && typeof a.label === 'string').map(a => Object.assign({}, a)) : null;
      const cards = Array.isArray(m.cards) ? m.cards.filter(x => typeof x === 'string') : null;
      chat.push({ id, role, text, actions, cards, images: images && images.length ? images : null, imageIds: imageIds && imageIds.length ? imageIds : null });
    }
    state.chat = chat;

    const la = state.lastAction;
    state.lastAction = la && la.type === 'add' && Array.isArray(la.recordIds)
      ? { type: 'add', recordIds: la.recordIds.filter(id => state.records.some(r => r.id === id)) }
      : null;
    return report;
  }

  // ---------- 图片存储：IndexedDB（localStorage 只存图片 id，避开 5MB 上限） ----------
  // 聊天图片的 dataURL 存 IndexedDB；消息里只保留 imageIds。旧版本直存 dataURL 的消息启动时自动迁移。
  const IMAGE_DB_NAME = 'ledgerAppMedia', IMAGE_STORE = 'images';
  // 内存缓存有上限：按字符数估算约 8–16MB，超出按最近最少使用淘汰（原 12M 字符，调低以减少图片常驻内存）。
  // 只缓存当前可视区附近加载过的图片；离屏 DOM 会释放 src，避免历史图片全部驻留内存。
  const IMAGE_CACHE_MAX_CHARS = 8 * 1024 * 1024;
  const imageCache = new Map();   // id -> dataURL（Map 的插入顺序即 LRU 顺序）
  let imageCacheChars = 0;
  let imageDb = null;             // IndexedDB 句柄；不可用时为 null，自动降级为 dataURL 直存

  function cacheGet(id) {
    if (!imageCache.has(id)) return null;
    const data = imageCache.get(id);
    imageCache.delete(id); imageCache.set(id, data);
    return data;
  }
  function cacheSet(id, data) {
    if (!data) return;
    if (imageCache.has(id)) { imageCacheChars -= (imageCache.get(id) || '').length; imageCache.delete(id); }
    imageCache.set(id, data); imageCacheChars += data.length;
    while (imageCacheChars > IMAGE_CACHE_MAX_CHARS && imageCache.size > 1) {
      const oldest = imageCache.keys().next().value;
      imageCacheChars -= (imageCache.get(oldest) || '').length;
      imageCache.delete(oldest);
    }
  }
  function cacheDelete(id) {
    if (!imageCache.has(id)) return;
    imageCacheChars -= (imageCache.get(id) || '').length;
    imageCache.delete(id);
    if (imageCacheChars < 0) imageCacheChars = 0;
  }
  function cacheClear() { imageCache.clear(); imageCacheChars = 0; }

  function initImageStore() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(false); return; }
      let req;
      try { req = indexedDB.open(IMAGE_DB_NAME, 1); } catch (e) { resolve(false); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => { imageDb = req.result; resolve(true); };
      req.onerror = () => { imageDb = null; resolve(false); };
      req.onblocked = () => { imageDb = null; resolve(false); };
    });
  }
  function idbRun(mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = imageDb.transaction(IMAGE_STORE, mode);
      const store = tx.objectStore(IMAGE_STORE);
      const result = fn(store);
      tx.oncomplete = () => resolve(result && result.result !== undefined ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  // 保存一张图片，返回 id；IndexedDB 不可用或写入失败时返回 null（调用方降级直存 dataURL）
  async function putImage(dataUrl) {
    if (!imageDb) return null;
    const id = 'im' + uid();
    try { await idbRun('readwrite', s => s.put({ id, data: dataUrl })); cacheSet(id, dataUrl); return id; }
    catch (e) { return null; }
  }
  async function getImage(id) {
    const cached = cacheGet(id);
    if (cached) return cached;
    if (!imageDb) return null;
    try {
      const rec = await idbRun('readonly', s => s.get(id));
      if (rec && rec.data) { cacheSet(id, rec.data); return rec.data; }
    } catch (e) { }
    return null;
  }
  async function deleteImages(ids) {
    if (!imageDb || !ids.length) return;
    ids.forEach(id => cacheDelete(id));
    try { await idbRun('readwrite', s => ids.forEach(id => s.delete(id))); } catch (e) { }
  }
  async function clearImageStore() {
    cacheClear();
    if (!imageDb) return;
    try { await idbRun('readwrite', s => s.clear()); } catch (e) { }
  }
  // 批量保存图片：返回写入成功的 id 数组，以及写失败需降级直存的 dataURL
  async function storeChatImages(dataUrls) {
    const imageIds = [], fallbackImages = [];
    for (const d of dataUrls) {
      const id = await putImage(d);
      if (id) imageIds.push(id); else fallbackImages.push(d);
    }
    return { imageIds, fallbackImages };
  }
  // 旧版本（dataURL 直存 localStorage）的聊天图片一次性迁移到 IndexedDB
  async function migrateChatImages() {
    if (!imageDb) return;
    let changed = false;
    for (const m of state.chat) {
      if (m.images && m.images.length) {
        const { imageIds, fallbackImages } = await storeChatImages(m.images);
        m.imageIds = (m.imageIds || []).concat(imageIds);
        m.images = fallbackImages.length ? fallbackImages : null;
        changed = true;
      }
    }
    if (changed) save();
    await gcChatImages();
  }
  // 回收不再被任何聊天消息引用的图片（消息超过 300 条被裁、撤销等）
  async function gcChatImages() {
    if (!imageDb) return;
    const used = new Set();
    for (const m of state.chat) (m.imageIds || []).forEach(id => used.add(id));
    try {
      const keys = await idbRun('readonly', s => s.getAllKeys());
      const unused = (keys || []).filter(k => !used.has(k));
      if (unused.length) await deleteImages(unused);
    } catch (e) { }
    for (const id of [...imageCache.keys()]) if (!used.has(id)) cacheDelete(id);
  }
  // 备份用：导出所有被引用的图片 { id: dataURL }
  async function exportChatImages() {
    const media = {}, ids = new Set();
    for (const m of state.chat) (m.imageIds || []).forEach(id => ids.add(id));
    for (const id of ids) { const d = await getImage(id); if (d) media[id] = d; }
    return media;
  }
  // 备份用：把 { id: dataURL } 写回 IndexedDB
  async function importChatImages(media) {
    if (!imageDb || !media || typeof media !== 'object') return;
    for (const [id, d] of Object.entries(media)) {
      if (!/^data:image\//.test(d)) continue;
      try { await idbRun('readwrite', s => s.put({ id, data: d })); cacheSet(id, d); } catch (e) { }
    }
  }

  // ---------- 周期 ----------
  function cycleStartFor(dateStr) {
    const rd = state.settings.resetDay;
    const d = new Date(dateStr + 'T00:00:00');
    const anchor = state.settings.cycleAnchor;
    if (anchor && dateStr >= anchor) {
      const next = nextResetAfter(anchor);
      if (dateStr < next) return anchor;
    }
    if (d.getDate() >= rd) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(rd)}`;
    const p = new Date(d.getFullYear(), d.getMonth() - 1, rd);
    return fmtDate(p);
  }
  function nextResetAfter(startStr) {
    const rd = state.settings.resetDay;
    const d = new Date(startStr + 'T00:00:00');
    if (startStr === state.settings.cycleAnchor) {
      const n = new Date(d.getFullYear(), d.getMonth(), rd);
      if (fmtDate(n) <= startStr) n.setMonth(n.getMonth() + 1);
      return fmtDate(n);
    }
    const n = new Date(d.getFullYear(), d.getMonth() + 1, rd);
    const next = fmtDate(n);
    // 手动“开始新一期”可能落在某个自然周期中间：锚点之前的那个周期到锚点前一天为止，
    // 否则锚点当期会和它之前的自然周期重叠，同一批流水被结转两次。
    const anchor = state.settings.cycleAnchor;
    if (anchor && startStr < anchor && anchor < next) return anchor;
    return next;
  }
  function cycleEnd(startStr) { const n = new Date(nextResetAfter(startStr) + 'T00:00:00'); n.setDate(n.getDate() - 1); return fmtDate(n); }
  function currentCycle() { return cycleStartFor(todayStr()); }
  function activeCycle() { return ui.cycleStart || currentCycle(); }
  function cycleRecords(startStr) {
    const end = nextResetAfter(startStr);
    return state.records.filter(r => r.date >= startStr && r.date < end);
  }
  function cycleLabel(startStr) {
    const end = cycleEnd(startStr);
    return `${startStr.slice(5).replace('-', '/')} – ${end.slice(5).replace('-', '/')}`;
  }
  function cycleList() {
    const cur = currentCycle();
    const list = [cur];
    let s = cur;
    const dates = state.records.map(r => r.date).sort();
    const earliest = dates.length ? cycleStartFor(dates[0]) : cur;
    // 默认保留近 12 期；有更早流水时继续向前，保证旧账仍能查看、统计和结转
    for (let i = 0; i < 1200 && (i < 11 || s > earliest); i++) {
      const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() - 1);
      s = cycleStartFor(fmtDate(d));
      if (!list.includes(s)) list.push(s); else break;
    }
    // 已删除的周期从列表隐藏；若之后又在该周期记了新流水，则自动重新显示
    const hidden = new Set(Array.isArray(state.hiddenCycles) ? state.hiddenCycles : []);
    return list.filter(cs => cs === cur || !hidden.has(cs) || cycleRecords(cs).length > 0);
  }
  // 删除一个历史周期的全部流水，并隐藏这个周期；返回删除摘要供弹窗/提示使用
  function deleteCycleData(cs) {
    if (!cs || cs === currentCycle()) return null;
    const end = nextResetAfter(cs);
    const inCycle = d => typeof d === 'string' && d >= cs && d < end;
    const removed = state.records.filter(r => inCycle(r.date));
    const ids = new Set(removed.map(r => r.id));
    state.records = state.records.filter(r => !ids.has(r.id));
    if (!Array.isArray(state.hiddenCycles)) state.hiddenCycles = [];
    if (!state.hiddenCycles.includes(cs)) state.hiddenCycles.push(cs);
    // 周期内的储蓄罐手动存取一并撤销；自动结转（settle）仍由 settlePiggy 按剩余流水重建
    let removedManual = 0;
    if (state.piggy && Array.isArray(state.piggy.logs)) {
      state.piggy.logs = state.piggy.logs.filter(x => {
        if (!x || !['in', 'external', 'out'].includes(x.type)) return true;
        const at = new Date(Number(x.at));
        if (!Number.isFinite(at.getTime()) || !inCycle(fmtDate(at))) return true;
        removedManual++;
        return false;
      });
    }
    if (state.settings && state.settings.ledgerWarned) {
      for (const k of Object.keys(state.settings.ledgerWarned)) if (k.endsWith('@' + cs)) delete state.settings.ledgerWarned[k];
    }
    if (state.lastAction && state.lastAction.type === 'add' && Array.isArray(state.lastAction.recordIds)) {
      const rest = state.lastAction.recordIds.filter(id => !ids.has(id));
      state.lastAction = rest.length ? { type: 'add', recordIds: rest } : null;
    }
    settlePiggy();
    save();
    return { records: removed.length, manualLogs: removedManual, income: sum(removed, 'income'), expense: sum(removed, 'expense') };
  }

  // ---------- 汇总 ----------
  function totalBudget() { return state.ledgers.reduce((s, l) => s + (Number(l.budget) || 0), 0); }
  function baseBalance() { return Number(state.settings.initialBalance) || 0; }
  // 期初余额是一次性起始资金：只计入最早有流水的那一期，之后各期只算当期流量。
  // 储蓄罐、账本、统计、AI 摘要全部走这里，避免同一笔底钱被重复计入。
  function cycleBase(cs) { return cs === firstCycle() ? baseBalance() : 0; }
  // 本期结余 = 首期期初余额 + 本期收入 − 本期全部支出；子账本额度只是使用上限，不进结余
  function cycleBalance(cs) {
    const r = cycleRecords(cs);
    return roundMoney(cycleBase(cs) + sum(r, 'income') - sum(r, 'expense'));
  }
  // 子账本已用金额的唯一口径：按 ledgerId 归集，账本卡、聊天预警、AI 摘要共用
  function ledgerSpent(ledger, cs) {
    if (!ledger) return 0;
    return roundMoney(cycleRecords(cs || currentCycle())
      .filter(r => r.type === 'expense' && r.ledgerId === ledger.id)
      .reduce((s, r) => s + (Number(r.amount) || 0), 0));
  }

  // ---------- 大类：名称、图标、语料库 ----------
  function catOf(id) { return CATEGORY_MAP[id] || UNCATEGORIZED; }
  function catName(id) { return catOf(id).name; }
  // 分类图标三种：内置 SVG、生成图、首字色块
  function catIconSvg(cat, size) {
    const c = typeof cat === 'string' ? catOf(cat) : (cat || UNCATEGORIZED);
    if (c.icon === 'text') return iconText([...c.name][0] || '?', c.color, size);
    if (ICONS[c.icon]) return iconSvg(c.icon, size);
    if (CAT_ICON_IMAGES.includes(c.icon)) return iconImg(c.icon, size);
    return iconSvg('more', size);
  }
  function catWords(id) { return state.catKeywords[id] || []; }
  // 大类自带的内置语料：内置大类的 keywords / 候选大类添加后带的 presetKeywords
  function catBuiltinWords(id) { return catOf(id).presetKeywords || catOf(id).keywords || []; }
  // 解析一行输入里的多个词：空格、逗号、顿号都能隔开；太长或只有数字标点的不要
  function parseWords(raw, exclude) {
    const out = [];
    for (const s of String(raw || '').split(/[,，、;；\s]+/)) {
      const w = s.trim();
      if (!w || w.length > 12 || !/[\u4e00-\u9fa5a-zA-Z]/.test(w) || w === exclude || out.includes(w)) continue;
      out.push(w);
    }
    return out;
  }
  // 往语料库里加词，返回加了几个
  function addCatWords(id, raw) {
    if (!CATEGORY_MAP[id] || CATEGORY_MAP[id].system) return 0;
    const list = state.catKeywords[id] || (state.catKeywords[id] = []);
    const builtin = catBuiltinWords(id);
    let n = 0;
    for (const w of parseWords(raw, CATEGORY_MAP[id].name)) {
      if (list.includes(w) || builtin.includes(w) || list.length >= 300) continue;
      list.push(w); n++;
    }
    if (n) save();
    return n;
  }
  function removeCatWord(id, word) {
    const list = state.catKeywords[id];
    const i = list ? list.indexOf(word) : -1;
    if (i >= 0) { list.splice(i, 1); save(); }
  }
  // 整栏替换（子账本弹层里那个输入框用）
  function setCatWords(id, raw) {
    if (!CATEGORY_MAP[id] || CATEGORY_MAP[id].system) return;
    const builtin = catBuiltinWords(id);
    state.catKeywords[id] = parseWords(raw, CATEGORY_MAP[id].name).filter(w => !builtin.includes(w)).slice(0, 300);
    save();
  }

  // ---------- 储蓄罐：每期结束自动结转净结余（正存负扣） ----------
  // 首期 = 最早有记录的周期（无记录时为当前期）；期初余额只计入首期，避免重复累计
  function firstCycle() {
    const dates = state.records.map(r => r.date).sort();
    return dates.length ? cycleStartFor(dates[0]) : currentCycle();
  }
  function cycleNet(cs) {
    const recs = cycleRecords(cs);
    let net = sum(recs, 'income') - sum(recs, 'expense');
    if (cs === firstCycle()) net += baseBalance();
    return roundMoney(net);
  }
  // 自动结转是“由流水推导出来的结果”，不是只增不减的历史：
  // 每次对账都按当前周期规则重算所有已结束周期，撤销旧规则/消失周期留下的结转。
  // 手动存取（in/external/out）是用户事实，原样保留；settle 日志每次重建，每个周期最多一条。
  function settlePiggy() {
    if (!state.piggy || typeof state.piggy !== 'object') state.piggy = { total: 0, settled: {}, logs: [] };
    const pg = state.piggy;
    if (!Array.isArray(pg.logs)) pg.logs = [];
    if (!pg.settled || typeof pg.settled !== 'object' || Array.isArray(pg.settled)) pg.settled = {};

    const closed = cycleList().slice(1); // [本期, 上一期, ...] → 去掉本期，其余都已结束
    const desired = {};
    const oldAt = {};
    for (const x of pg.logs) {
      if (x && x.type === 'settle' && x.cycle && oldAt[x.cycle] === undefined && Number.isFinite(Number(x.at))) oldAt[x.cycle] = Number(x.at);
    }
    for (const cs of closed) desired[cs] = cycleNet(cs);

    const manual = pg.logs.filter(x => x && x.type !== 'settle' && ['in', 'external', 'out'].includes(x.type) && Number.isFinite(Number(x.amount)));
    const auto = [];
    for (const cs of closed) {
      const net = desired[cs];
      if (!net) continue;
      const at = oldAt[cs] !== undefined ? oldAt[cs] : new Date(nextResetAfter(cs) + 'T00:00:00').getTime();
      auto.push({ cycle: cs, amount: net, at, type: 'settle' });
    }
    const logs = manual.concat(auto).sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    const total = roundMoney(logs.reduce((s, x) => s + (Number(x.amount) || 0), 0));
    const settled = {};
    for (const cs of closed) if (desired[cs]) settled[cs] = desired[cs];

    const changed = JSON.stringify({ total: pg.total, settled: pg.settled, logs: pg.logs }) !== JSON.stringify({ total, settled, logs });
    if (changed) { pg.total = total; pg.settled = settled; pg.logs = logs; save(); }
    return changed;
  }
  // 储蓄罐手动存取会生成一笔“转账”流水（存入=支出、取出=收入），统计页可选择排除
  // 新流水带 transfer 标记；旧流水按备注识别。转账流水只能通过储蓄罐操作生成/撤销，流水页禁止直接改删。
  function isTransfer(r) { return r.transfer === true || r.note === '储蓄罐存入' || r.note === '储蓄罐取出'; }
  function piggyIn(amount, fromBalance) {
    amount = roundMoney(amount);
    if (!(amount > 0)) return;
    const pg = state.piggy;
    pg.logs.push({ amount, at: Date.now(), type: fromBalance ? 'in' : 'external' });
    if (fromBalance) addRecords([{ type: 'expense', amount, categoryId: null, note: '储蓄罐存入', date: todayStr(), transfer: true }]);
    settlePiggy();
    save();
  }
  function piggyOut(amount) {
    amount = roundMoney(amount);
    if (!(amount > 0)) return;
    const pg = state.piggy;
    pg.logs.push({ amount: -amount, at: Date.now(), type: 'out' });
    addRecords([{ type: 'income', amount, incomeCat: '其他', note: '储蓄罐取出', date: todayStr(), transfer: true }]);
    settlePiggy();
    save();
  }

  // ---------- 储蓄罐独立页 ----------
  function piggyImg() {
    return `<canvas class="piggy-img" id="piggy-canvas" width="384" height="384"></canvas>`;
  }
  // 176 帧不一次性解码：只在当前帧前后保留一个小窗口（约 24MB 以内），
  // 播放时向前预加载、离开窗口的帧立即释放；离开储蓄罐页 600ms 后全部释放。
  let piggyTimer = null, piggyReleaseTimer = null;
  const piggyFrames = new Map(); // index -> Image
  const PIGGY_N = 176, PIGGY_MS = 42, PIGGY_AHEAD = 28, PIGGY_BEHIND = 3;
  function piggyFrameUrl(i) {
    return (window.PIGGY_FRAMES && window.PIGGY_FRAMES[i]) || `piggy-frames/f${String(i).padStart(3, '0')}.webp`;
  }
  function ensurePiggyWindow(center, onReady, ahead, behind) {
    ahead = ahead || PIGGY_AHEAD; behind = behind === undefined ? PIGGY_BEHIND : behind;
    const keep = new Set();
    for (let d = -behind; d < ahead; d++) keep.add((center + d + PIGGY_N) % PIGGY_N);
    for (const idx of keep) {
      if (piggyFrames.has(idx)) continue;
      const im = new Image();
      piggyFrames.set(idx, im);
      im.onload = () => {
        if (piggyFrames.get(idx) !== im) return;
        if (onReady) onReady(idx, im);
      };
      im.onerror = () => { if (piggyFrames.get(idx) === im) { im.onload = null; piggyFrames.delete(idx); } };
      im.src = piggyFrameUrl(idx);
    }
    // 释放不在窗口内的帧，真正减少解码位图驻留
    for (const [idx, im] of [...piggyFrames]) {
      if (keep.has(idx)) continue;
      im.onload = null; im.onerror = null; im.src = '';
      piggyFrames.delete(idx);
    }
    if (onReady) { const cur = piggyFrames.get(center); if (cur && cur.complete && cur.naturalWidth) onReady(center, cur); }
  }
  function releasePiggyFrames() {
    for (const im of piggyFrames.values()) { im.onload = null; im.onerror = null; im.src = ''; }
    piggyFrames.clear();
    if (piggyReleaseTimer) { clearTimeout(piggyReleaseTimer); piggyReleaseTimer = null; }
  }
  function stopPiggyAnim() {
    if (piggyTimer) { cancelAnimationFrame(piggyTimer); piggyTimer = null; }
    if (piggyReleaseTimer) clearTimeout(piggyReleaseTimer);
    // 等翻页动画结束再释放，避免滑动过程中画面突然空掉
    piggyReleaseTimer = setTimeout(releasePiggyFrames, 600);
  }
  // 切后台/页面隐藏：不等 600ms 定时器（后台 JS 计时器可能被暂停），立即停 RAF 并释放全部帧位图
  function pausePiggyForBackground() {
    if (piggyTimer) { cancelAnimationFrame(piggyTimer); piggyTimer = null; }
    if (piggyReleaseTimer) { clearTimeout(piggyReleaseTimer); piggyReleaseTimer = null; }
    releasePiggyFrames();
  }
  function resumePiggyAfterBackground() {
    if (ui.view === 'piggy' && document.getElementById('piggy-canvas')) startPiggyAnim();
  }
  function startPiggyAnim() {
    const cv = document.getElementById('piggy-canvas');
    if (!cv) return;
    if (piggyTimer) { cancelAnimationFrame(piggyTimer); piggyTimer = null; }
    if (piggyReleaseTimer) { clearTimeout(piggyReleaseTimer); piggyReleaseTimer = null; }
    const ctx = cv.getContext('2d');
    const draw = i => {
      const im = piggyFrames.get(i);
      if (im && im.complete && im.naturalWidth) {
        ctx.clearRect(0, 0, 384, 384);
        ctx.drawImage(im, 0, 0, 384, 384);
      }
    };
    // 系统开启“减少动态效果”时只画首帧静态图，不启动 RAF 循环
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      ensurePiggyWindow(0, (idx) => { if (idx === 0) draw(0); }, 1, 0);
      draw(0);
      return;
    }
    ensurePiggyWindow(0, (idx) => { if (idx === 0) draw(0); });
    let last = -1;
    const t0 = performance.now();
    const tick = now => {
      if (!document.getElementById('piggy-canvas')) { piggyTimer = null; stopPiggyAnim(); return; }
      const i = Math.floor((now - t0) / PIGGY_MS) % PIGGY_N;
      if (i !== last) { ensurePiggyWindow(i); draw(i); last = i; }
      piggyTimer = requestAnimationFrame(tick);
    };
    draw(0);
    piggyTimer = requestAnimationFrame(tick);
  }
  function spawnCoins(host) {
    for (let i = 0; i < 8; i++) {
      const c = document.createElement('span');
      c.className = 'burst-coin';
      const ang = (-165 + i * 21 + Math.random() * 10) * Math.PI / 180;
      const dist = 55 + Math.random() * 55;
      c.style.setProperty('--dx', (Math.cos(ang) * dist).toFixed(1) + 'px');
      c.style.setProperty('--dy', (Math.sin(ang) * dist).toFixed(1) + 'px');
      c.style.setProperty('--rot', Math.round(Math.random() * 360 + 180) + 'deg');
      c.style.animationDelay = (Math.random() * .08).toFixed(2) + 's';
      host.appendChild(c);
      setTimeout(() => c.remove(), 1100);
    }
  }
  function coinPile(total) {
    const n = total <= 0 ? 0 : total < 100 ? 2 : total < 500 ? 4 : total < 2000 ? 6 : total < 5000 ? 8 : 10;
    const pos = [[22, 26], [46, 26], [70, 26], [94, 26], [118, 26], [34, 17], [58, 17], [82, 17], [106, 17], [70, 8]];
    let s = '';
    for (let i = 0; i < n; i++) {
      const [x, y] = pos[i];
      s += `<ellipse cx="${x}" cy="${y + 1.5}" rx="11" ry="4.6" fill="#D9992B"/><ellipse cx="${x}" cy="${y}" rx="11" ry="4.6" fill="#F5C05C" stroke="#D9992B" stroke-width="1.2"/><ellipse cx="${x}" cy="${y - .6}" rx="7" ry="2.8" fill="#F8D47E"/>`;
    }
    return `<svg viewBox="0 0 140 36" class="coin-pile">${s}</svg>`;
  }
  function renderPiggy() {
    settlePiggy();
    const pg = state.piggy, hide = state.settings.hideBalance;
    const cs = currentCycle();
    const net = cycleNet(cs);
    const end = cycleEnd(cs);
    const totalDays = Math.round((new Date(end) - new Date(cs)) / 86400000) + 1;
    const passed = Math.min(totalDays, Math.max(1, Math.round((new Date(todayStr()) - new Date(cs)) / 86400000) + 1));
    const remainDays = Math.max(1, totalDays - passed + 1);
    const pct = Math.min(100, passed / totalDays * 100);
    const settleLogs = pg.logs.filter(x => x.type === 'settle');
    const last = settleLogs[settleLogs.length - 1];
    const logs = pg.logs.slice().reverse();
    $('#piggy-scroll').innerHTML = `
      <div class="piggy-hero">
        <span class="coin-fall f1"></span><span class="coin-fall f2"></span><span class="coin-fall f3"></span>
        <button class="stats-btn ph-in" id="pg-in2"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="16" r="4.5"/><path d="M12 11V4m0 0 l-3 3m3-3 l3 3"/></svg>存钱</button>
        <button class="stats-btn ph-out" id="pg-out2" ${pg.total <= 0 ? 'disabled style="opacity:.4"' : ''}><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4.5"/><path d="M12 13v7m0 0 l-3 -3m3 3 l3 -3"/></svg>取出</button>
        <div class="ph-label">累计已存 <button id="pg-eye">${uiIcon(hide ? 'eyeOff' : 'eye', 18)}</button></div>
        <div class="ph-amount ${pg.total < 0 ? 'over' : ''}">${hide ? '****' : money(pg.total)}</div>
        <div class="ph-sub">已结转 ${settleLogs.length} 期${last ? ` · 最近 ${cycleLabel(last.cycle)} ${last.amount >= 0 ? '+' : ''}${money(last.amount)}` : ''}</div>
        <div class="ph-pig" id="ph-pig">${piggyImg()}${coinPile(pg.total)}</div>
      </div>
      <div class="piggy-netcard">
        <div class="pn-top"><span>本期净结余 <b class="${net < 0 ? 'over' : ''}">${hide ? '**' : money(net)}</b> · 距期末 ${remainDays} 天</span></div>
        <div class="progress"><div style="width:${pct}%"></div><span class="paw-marker" style="left:${Math.min(97, pct)}%">${UI.paw}</span></div>
        <div class="pn-sub">期末按结余自动入罐，正存负扣；期初余额只算首期</div>
      </div>
      <div class="section-title"><span class="hl">存取记录</span></div>
      ${logs.length ? logs.map((x, i) => `<div class="pg-logcard" style="animation-delay:${Math.min(i * 40, 320)}ms">
        ${iconSvg(x.type === 'out' ? 'income' : 'piggy', 34)}
        <div class="pg-li"><div class="pg-lt">${x.type === 'out' ? '取出到本期' : x.type === 'in' ? '从本期结余存入' : x.type === 'external' ? '登记已有存款' : `${cycleLabel(x.cycle)} 结转`}<span class="pg-tag ${x.type === 'out' ? 'out' : ''}">${x.type === 'out' ? '已取出' : x.type === 'in' || x.type === 'external' ? '已存入' : (x.amount < 0 ? '已扣减' : '已入罐')}</span></div><div class="pg-ld">${new Date(x.at).toLocaleDateString('zh-CN')}</div></div>
        <div class="pg-la ${x.amount < 0 ? 'over' : 'pg-in'}">${x.amount >= 0 ? '+' : ''}${money(x.amount)}</div></div>`).join('')
      : '<div class="empty-hint">还没有记录，本期结束会自动入账。</div>'}
      <div style="height:30px"></div>`;
    $('#pg-eye').onclick = () => { state.settings.hideBalance = !hide; save(); renderPiggy(); };
    $('#pg-in2').onclick = openPiggyIn;
    if (pg.total > 0) $('#pg-out2').onclick = openPiggyOut;
    const pig = $('#ph-pig');
    pig.onclick = () => { pig.classList.remove('bounce'); void pig.offsetWidth; pig.classList.add('bounce'); spawnCoins(pig); };
    startPiggyAnim();
  }
  function openPiggyIn() {
    const available = cycleBalance(currentCycle());
    let mode = available > 0 ? 'balance' : 'external';
    openModal(`<div class="modal-mask"><div class="modal"><h2>存钱到储蓄罐</h2>
      <div class="form-row"><div class="seg" id="pg-in-mode">
        <button data-m="balance" class="${mode === 'balance' ? 'sel' : ''}" ${available <= 0 ? 'disabled style="opacity:.4"' : ''}>结余转入</button>
        <button data-m="external" class="${mode === 'external' ? 'sel' : ''}">已有存款</button></div></div>
      <div class="form-row"><label id="pg-in-label"></label><input id="pg-in-amt" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00"></div>
      <div class="modal-btns"><button class="btn-ghost" id="pg-in-cancel">取消</button><button class="btn-primary" id="pg-in-ok">存入</button></div></div></div>`);
    const syncMode = () => {
      $$('#pg-in-mode button').forEach(b => b.classList.toggle('sel', b.dataset.m === mode));
      $('#pg-in-label').textContent = mode === 'balance'
        ? `转入金额（本期可用 ${money(available)} 元，将扣减账本结余）`
        : '已有存款金额（只加入储蓄罐，不改账本、不记收支）';
    };
    $$('#pg-in-mode button').forEach(b => b.onclick = () => { if (!b.disabled) { mode = b.dataset.m; syncMode(); } });
    syncMode();
    $('#pg-in-cancel').onclick = closeModal;
    $('#pg-in-ok').onclick = () => {
      const raw = parseFloat($('#pg-in-amt').value);
      const amt = Math.round(raw * 100) / 100;
      if (!Number.isFinite(raw) || !(amt > 0)) { toast('请输入正确金额'); return; }
      if (mode === 'balance' && amt > available) { toast('不能超过本期可用结余'); return; }
      piggyIn(amt, mode === 'balance'); closeModal(); renderPiggy();
      toast(mode === 'balance' ? `已从本期结余存入 ${money(amt)} 元` : `已登记已有存款 ${money(amt)} 元`);
    };
  }
  function openPiggyOut() {
    const pg = state.piggy;
    openModal(`<div class="modal-mask"><div class="modal"><h2>从储蓄罐取出</h2>
      <div class="form-row"><label>取出金额（罐内 ${money(pg.total)} 元，取出后计为本期收入）</label><input id="pg-amt" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="0.00"></div>
      <div class="modal-btns"><button class="btn-ghost" id="pg-cancel">取消</button><button class="btn-primary" id="pg-ok">取出</button></div></div></div>`);
    $('#pg-cancel').onclick = closeModal;
    $('#pg-ok').onclick = () => {
      const raw = parseFloat($('#pg-amt').value);
      const amt = Math.round(raw * 100) / 100;
      if (!Number.isFinite(raw) || !(amt > 0)) { toast('请输入正确金额'); return; }
      if (amt > pg.total) { toast('不能超过罐内余额'); return; }
      piggyOut(amt); closeModal(); renderPiggy(); toast(`已取出 ${money(amt)} 元，计入本期收入`);
    };
  }
  function sum(records, type) { return roundMoney(records.filter(r => r.type === type).reduce((s, r) => s + (Number(r.amount) || 0), 0)); }
  function ledgerOf(catId) { return state.ledgers.find(l => l.categoryId === catId); }

  // ---------- 视图切换（顶栏固定，仅下方内容区平移） ----------
  const VIEW_ORDER = { chat: 0, ledger: 1, piggy: 2, settings: 3, stats: 4, budget: 5, cats: 6 };
  const TAB_FOR_VIEW = { chat: 'chat', ledger: 'ledger', piggy: 'piggy', stats: 'ledger', budget: 'ledger', cats: 'ledger' };
  const CYCLE_TABS = ['chat', 'ledger', 'piggy'];
  let animating = false;
  let lastCycleTab = 'chat';
  function activeTabFor(view) { return TAB_FOR_VIEW[view] || null; }
  // 顶栏三槽循环轮转：当前页居中，左=循环上一页，右=循环下一页
  function cycleTabSlots(active) {
    const idx = CYCLE_TABS.indexOf(active);
    if (idx < 0) return null;
    return { left: CYCLE_TABS[(idx + CYCLE_TABS.length - 1) % CYCLE_TABS.length], center: CYCLE_TABS[idx], right: CYCLE_TABS[(idx + 1) % CYCLE_TABS.length] };
  }
  // 紧凑三标签组（max-width 220px，靠左）：组内三槽 18% / 50% / 82%，当前页在中间槽高亮；不铺满整行、不挤齿轮
  function cycleSlotPositions(width) {
    const w = Math.max(0, Number(width) || 0);
    return { left: Math.round(w * 0.18), center: Math.round(w * 0.5), right: Math.round(w * 0.82) };
  }
  function layoutCycleTabs() {
    const nav = $('#top-tabs');
    if (!nav) return;
    const w = nav.clientWidth;
    if (!w) return;
    const xs = cycleSlotPositions(w);
    $$('#top-tabs .page-tab').forEach(tab => {
      const slot = tab.dataset.slot || 'center';
      tab.style.setProperty('--tab-x', xs[slot] + 'px');
    });
  }
  function renderTabs(previewView) {
    const view = previewView || ui.view;
    const active = activeTabFor(view);
    if (active) lastCycleTab = active;
    const base = active || lastCycleTab;
    const slots = cycleTabSlots(base) || cycleTabSlots('chat');
    const slotMap = { [slots.left]: 'left', [slots.center]: 'center', [slots.right]: 'right' };
    $$('#top-tabs .page-tab').forEach(s => {
      s.dataset.slot = slotMap[s.dataset.v] || 'center';
      const on = s.dataset.v === active;
      s.classList.toggle('on', on);
      s.classList.toggle('hl', on);
      if (on) s.setAttribute('aria-current', 'page'); else s.removeAttribute('aria-current');
    });
    layoutCycleTabs();
    const gear = $('#btn-open-settings');
    if (gear) gear.classList.toggle('on', view === 'settings');
  }
  function renderView(view) {
    if (view !== 'piggy') stopPiggyAnim();
    if (view === 'ledger') renderLedger();
    if (view === 'piggy') renderPiggy();
    if (view === 'stats') renderStats();
    if (view === 'settings') renderSettings();
    if (view === 'budget') renderBudget();
    if (view === 'cats') renderCats();
    if (view === 'chat') {
      scrollChat();
      if (typeof renderQuickPresets === 'function') renderQuickPresets(false);
    }
  }
  function show(view, forceDir) {
    const from = $('.view.active'), to = $(`#view-${view}`);
    if (!to || from === to || animating) { if (from === to) { /* 同页只刷新 */ } else return; }
    ui.view = view;
    renderTabs();
    renderView(view);
    if (!from || from === to) { to.classList.add('active'); return; }
    const dir = forceDir || (VIEW_ORDER[view] >= VIEW_ORDER[from.id.replace('view-', '')] ? 1 : -1);
    animating = true;
    to.classList.add('active', 'anim');
    from.classList.add('anim');
    from.style.zIndex = 1; to.style.zIndex = 2;
    to.style.transition = 'none'; from.style.transition = 'none';
    to.style.transform = `translateX(${dir * 100}%)`;
    from.style.transform = 'translateX(0)';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const tr = 'transform .27s cubic-bezier(.2,.7,.25,1)';
      to.style.transition = tr; from.style.transition = tr;
      to.style.transform = 'translateX(0)';
      from.style.transform = `translateX(${-dir * 28}%)`;
    }));
    setTimeout(() => {
      from.classList.remove('active', 'anim');
      to.classList.remove('anim');
      from.style.cssText = ''; to.style.cssText = '';
      animating = false;
    }, 290);
  }
  window.handleBack = function () {
    if ($('.modal-mask')) { closeModal(); return 'handled'; }
    if (ui.view === 'piggy') { show('ledger'); return 'handled'; }
    if (ui.view === 'stats' || ui.view === 'settings' || ui.view === 'budget') { show('ledger'); return 'handled'; }
    if (ui.view === 'cats') { show('budget'); return 'handled'; }
    if (ui.view === 'ledger') { show('chat'); return 'handled'; }
    return 'exit';
  };

  // ---------- 主题 ----------
  function isScheduledDark(now) {
    const s = state.settings;
    const toMin = (v, fallback) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(v || '');
      if (!m) return fallback;
      return Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]);
    };
    const start = toMin(s.darkStart, 22 * 60), end = toMin(s.darkEnd, 7 * 60);
    const cur = now.getHours() * 60 + now.getMinutes();
    if (start === end) return true; // 起止相同：全天深色
    return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
  }
  function applyTheme() {
    const s = state.settings;
    document.body.dataset.theme = s.theme;
    let mode = s.mode;
    if (mode === 'system') mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    if (mode === 'scheduled') mode = isScheduledDark(new Date()) ? 'dark' : 'light';
    document.body.dataset.mode = mode;
    if (window.Android && Android.setStatusBar) {
      const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim();
      try { Android.setStatusBar(bg, mode === 'light'); } catch (e) { }
    }
    syncScheduledThemeTimer();
  }
  // 只有“定时深色”且页面可见时才需要每 30 秒检查一次；切后台/隐藏时清掉定时器
  let scheduledThemeTimer = null;
  function stopScheduledThemeTimer() {
    if (scheduledThemeTimer) { clearInterval(scheduledThemeTimer); scheduledThemeTimer = null; }
  }
  function syncScheduledThemeTimer() {
    const need = state.settings.mode === 'scheduled' && !document.hidden;
    if (need && !scheduledThemeTimer) {
      scheduledThemeTimer = setInterval(() => { if (!document.hidden && state.settings.mode === 'scheduled') applyTheme(); }, 30000);
    } else if (!need) {
      stopScheduledThemeTimer();
    }
  }
  // 页面隐藏/切后台：停掉定时主题检查与储蓄罐动画，立即释放帧位图
  function onAppHidden() {
    stopScheduledThemeTimer();
    if (typeof pausePiggyForBackground === 'function') pausePiggyForBackground();
  }
  // 回到前台：恢复主题（按需重启定时器）与储蓄罐动画
  function onAppVisible() {
    applyTheme();
    if (typeof resumePiggyAfterBackground === 'function') resumePiggyAfterBackground();
  }
  window.__appPause = onAppHidden;
  window.__appResume = onAppVisible;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  document.addEventListener('visibilitychange', () => { if (document.hidden) onAppHidden(); else onAppVisible(); });
  window.addEventListener('pagehide', onAppHidden);
  window.addEventListener('pageshow', onAppVisible);

  // ---------- Toast ----------
  let toastTimer;
  function toast(text, undoFn) {
    const t = $('#toast');
    t.innerHTML = esc(text) + (undoFn ? '<button id="toast-undo">撤销</button>' : '');
    t.classList.add('show');
    if (undoFn) $('#toast-undo').onclick = () => { undoFn(); t.classList.remove('show'); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), undoFn ? 5000 : 2200);
  }

  // ---------- 聊天 ----------
  const MAX_MSG_CHARS = 12000; // 单条聊天消息上限，防止长 AI 回复把 localStorage 5MB 配额一次撑爆
  const CHAT_IMAGE_MAX_SIDE = 800;   // 新保存聊天图片的最长边（原 960）：缩放后再存，显著减小 IndexedDB 占用
  const CHAT_IMAGE_QUALITY = 0.72;   // WebP 优先，WebView/浏览器不支持编码 WebP 时回退 JPEG
  const legacyImageSrcs = new WeakMap();      // 旧格式 dataURL，避免写进 DOM 属性重复占内存
  const chatImageUnloadTimers = new WeakMap();
  let chatImageObserver = null;
  function loadChatImage(img) {
    if (!img || !img.isConnected || img.dataset.loaded === '1' || img.dataset.missing === '1' || img.dataset.loading === '1') return;
    const legacySrc = legacyImageSrcs.get(img);
    if (legacySrc) { img.src = legacySrc; img.dataset.loaded = '1'; img.classList.remove('released'); return; }
    const id = img.dataset.imageId;
    if (!id) return;
    img.dataset.loading = '1';
    getImage(id).then(src => {
      delete img.dataset.loading;
      if (!img.isConnected) return;
      if (src) { img.src = src; img.dataset.loaded = '1'; img.classList.remove('released'); }
      else { img.dataset.missing = '1'; img.alt = '图片已丢失'; img.classList.add('missing'); }
    }).catch(() => { delete img.dataset.loading; });
  }
  function releaseChatImage(img) {
    if (!img || !img.isConnected || img.dataset.loaded !== '1') return;
    img.removeAttribute('src'); img.dataset.loaded = '0'; img.classList.add('released');
  }
  function ensureChatImageObserver() {
    if (chatImageObserver) return chatImageObserver;
    if (!('IntersectionObserver' in window)) return null;
    const root = document.getElementById('chat-list');
    if (!root) return null;
    // 只加载视口附近约 500px 的图片；离开视口 800ms 后释放 src，回滚时再按需读库
    chatImageObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const img = entry.target;
        if (entry.isIntersecting) {
          const timer = chatImageUnloadTimers.get(img);
          if (timer) { clearTimeout(timer); chatImageUnloadTimers.delete(img); }
          loadChatImage(img);
        } else if (img.dataset.loaded === '1') {
          const timer = setTimeout(() => { releaseChatImage(img); chatImageUnloadTimers.delete(img); }, 800);
          chatImageUnloadTimers.set(img, timer);
        }
      }
    }, { root, rootMargin: '500px 0px' });
    return chatImageObserver;
  }
  function observeChatImage(img) {
    const obs = ensureChatImageObserver();
    if (obs) { obs.observe(img); return; }
    setTimeout(() => loadChatImage(img), 0); // 老 WebView 不支持 IntersectionObserver 时退回立即加载
  }
  function resetChatImageObserver() {
    if (chatImageObserver) { chatImageObserver.disconnect(); chatImageObserver = null; }
  }
  function addMsg(role, text, actions, cards, images, imageIds) {
    let body = String(text ?? '');
    if (body.length > MAX_MSG_CHARS) body = body.slice(0, MAX_MSG_CHARS) + '\n…（内容过长，已截断）';
    const msg = { id: uid(), role, text: body, actions, cards: cards || null, images: images || null, imageIds: imageIds && imageIds.length ? imageIds : null };
    state.chat.push(msg);
    if (state.chat.length > 300) { state.chat = state.chat.slice(-300); gcChatImages(); }
    save();
    appendMsg(msg);
    scrollChat();
    return msg;
  }
  function appendMsg(m) {
    const ids = m.imageIds && m.imageIds.length ? m.imageIds : [];
    const legacy = m.images && m.images.length ? m.images : [];
    const div = document.createElement('div');
    div.className = `msg ${m.role}` + (m.cards && m.cards.length ? ' has-cards' : '') + (ids.length + legacy.length ? ' has-images' : '');
    if (ids.length + legacy.length) {
      const box = document.createElement('div');
      box.className = 'msg-images' + (ids.length + legacy.length === 1 ? ' single' : '');
      div.appendChild(box);
      // 旧格式：dataURL 直存在消息里（未迁移或 IndexedDB 不可用时的降级）
      for (const src of legacy) {
        if (!/^data:image\/(jpeg|png|webp);base64,/i.test(src)) continue;
        const img = document.createElement('img');
        img.className = 'msg-image'; img.alt = '聊天图片';
        legacyImageSrcs.set(img, src);
        img.onclick = () => { const s = img.getAttribute('src'); if (s) openImageViewer(s); };
        box.appendChild(img);
        observeChatImage(img);
      }
      // 新格式：消息里只存 id，图片从 IndexedDB 异步读取
      for (const id of ids) {
        const img = document.createElement('img');
        img.className = 'msg-image'; img.alt = '聊天图片';
        img.dataset.imageId = id;
        img.onclick = () => { if (img.getAttribute('src')) openImageViewer(img.src); };
        box.appendChild(img);
        observeChatImage(img);
      }
    }
    if (m.cards && m.cards.length) {
      const box = document.createElement('div');
      box.className = 'rec-cards';
      for (const rid of m.cards) {
        const r = state.records.find(x => x.id === rid);
        const el = document.createElement('div');
        el.innerHTML = recCardHtml(r);
        const card = el.firstElementChild;
        if (card && r) card.onclick = () => openRecordModal(r);
        if (card) box.appendChild(card);
      }
      div.appendChild(box);
    }
    if (m.text) { const t = document.createElement('div'); t.className = 'msg-text'; t.innerHTML = esc(m.text); div.appendChild(t); }
    if (m.actions && m.actions.length) {
      const box = document.createElement('div');
      box.className = 'msg-actions';
      m.actions.forEach((a, i) => {
        const b = document.createElement('button');
        b.textContent = a.label;
        b.onclick = () => handleAction(a, m.id);
        box.appendChild(b);
      });
      div.appendChild(box);
    }
    $('#chat-list').appendChild(div);
  }
  // 明细卡：图标+分类+日期+金额；下方标明扣款去向（子账本剩余 / 总账结余）
  function recCardHtml(r) {
    if (!r) return '<div class="rec-card"><div class="rc-sub">这条记录已删除</div></div>';
    const isInc = r.type === 'income';
    const cat = isTransfer(r) ? '储蓄罐转账' : isInc ? (r.incomeCat || '收入') : catName(r.categoryId);
    let sub;
    if (isInc) sub = `总账 · 本期结余 ${money(cycleBalance(r.date >= currentCycle() ? currentCycle() : cycleStartFor(r.date)))}`;
    else {
      const ledger = state.ledgers.find(l => l.id === r.ledgerId);
      if (ledger) {
        const cs = cycleStartFor(r.date);
        const spent = ledgerSpent(ledger, cs);
        const left = (Number(ledger.budget) || 0) - spent;
        sub = `${esc(catName(ledger.categoryId))}子账本 · ` + (ledger.budget > 0
          ? (left < 0 ? `<span class="over">已超支 ${money(-left)}</span>` : `剩余 ${money(left)}`)
          : `本期已花 ${money(spent)}`);
      } else sub = `总账 · 本期结余 ${money(cycleBalance(cycleStartFor(r.date)))}`;
    }
    return `<div class="rec-card"><div class="rc-main">${isInc ? iconSvg('income', 38) : catIconSvg(r.categoryId, 38)}
      <div class="rc-info"><div class="rc-cat">${esc(cat)}</div><div class="rc-date">${esc(String(r.date).replace(/-/g, '.'))}</div></div>
      <div class="rc-amt ${isInc ? 'income' : ''}">${isInc ? '+' : '-'}${money(r.amount)}</div><span class="rc-go">›</span></div>
      <div class="rc-sub">${sub}</div></div>`;
  }
  const REPLY_PHRASES = ['已入账，继续安心忙吧～', '好啦，这笔已经记好了。', '记上啦，花钱心里有数～', '收到，这笔已入账。', '记好啦，继续保持～'];
  function replyRecords(ids) {
    const parts = [REPLY_PHRASES[Math.floor(Math.random() * REPLY_PHRASES.length)]];
    for (const id of ids) {
      const r = state.records.find(x => x.id === id);
      if (!r || r.type !== 'expense') continue;
      const ledger = state.ledgers.find(l => l.id === r.ledgerId);
      if (ledger && ledger.budget > 0) {
        const spent = ledgerSpent(ledger, cycleStartFor(r.date));
        const left = ledger.budget - spent;
        if (left < 0) parts.push(`注意：「${catName(ledger.categoryId)}」已超支 ${money(-left)} 元。`);
        else if (left / ledger.budget < 0.1) parts.push(`「${catName(ledger.categoryId)}」只剩 ${money(left)} 元了，悠着点。`);
      }
    }
    if (state.records.length > 0 && state.records.length % 50 === 0) parts.push(`已经记了 ${state.records.length} 条啦，建议去「设置 → 数据」导出备份。`);
    addMsg('bot', parts.join('\n'), [{ label: '撤销', action: 'undo' }], ids);
  }
  function renderChat() {
    resetChatImageObserver();
    $('#chat-list').innerHTML = '';
    state.chat.forEach(appendMsg);
    scrollChat();
    if (typeof renderQuickPresets === 'function') renderQuickPresets(false);
  }
  function scrollChat() { const el = $('#chat-list'); requestAnimationFrame(() => el.scrollTop = el.scrollHeight); }

  function handleAction(a, msgId) {
    if (a.action === 'undo') { undoLast(); removeActions(msgId); }
    if (a.action === 'pickCategory') { commitCategory(a.data.item, a.data.categoryId); removeActions(msgId); }
    if (a.action === 'pickCategoryAll') {
      openCategoryPicker('算哪个大类？', cid => { commitCategory(a.data.item, cid); removeActions(msgId); });
    }
    if (a.action === 'createLedger') { removeActions(msgId); show('ledger'); openLedgerModal(a.data.categoryId); }
    if (a.action === 'none') removeActions(msgId);
  }
  // 用户选定大类后入账，并记住这个备注词
  function commitCategory(item, catId) {
    item.categoryId = CATEGORY_MAP[catId] ? catId : UNCATEGORIZED.id;
    learnWord(item, item.categoryId);
    const ids = addRecords([item]);
    replyRecords(ids);
    state.lastAction = { type: 'add', recordIds: ids }; save();
    if (typeof refreshQuickPresets === 'function') refreshQuickPresets();
  }
  // 全部大类选择弹层（分类多的时候，聊天里只放几个按钮）
  function openCategoryPicker(title, onPick) {
    openModal(`<div class="modal-mask"><div class="modal"><h2>${esc(title)}</h2>
      <div class="cat-pick" id="cp-cats">${CATEGORIES.map(c => `<button class="quick-cat" data-cat="${esc(c.id)}">${catIconSvg(c, 40)}<span>${esc(c.name)}</span></button>`).join('')}</div>
      <div class="modal-btns"><button class="btn-ghost" id="cp-cancel">取消</button></div></div></div>`);
    $$('#cp-cats .quick-cat').forEach(b => b.onclick = () => { const id = b.dataset.cat; closeModal(); onPick(id); });
    $('#cp-cancel').onclick = closeModal;
  }
  function removeActions(msgId) {
    const m = state.chat.find(c => c.id === msgId);
    if (m) { m.actions = null; save(); renderChat(); }
  }

  function learnWord(item, catId) {
    if (!CATEGORY_MAP[catId] || catId === UNCATEGORIZED.id) return;
    const w = (item.note || '').replace(/[的了和与以及]/g, '').trim();
    if (w && w.length >= 2 && w.length <= 6 && !catName(catId).includes(w)) {
      state.learned[catId] = state.learned[catId] || [];
      if (!state.learned[catId].includes(w) && !catBuiltinWords(catId).includes(w) && !catWords(catId).includes(w)) {
        state.learned[catId].push(w);
      }
    }
  }

  // 子账本用量预警：到 80% / 100% 时在聊天里提醒（每期每档只提醒一次）
  function checkLedgerWarn() {
    const cs = currentCycle();
    state.settings.ledgerWarned = state.settings.ledgerWarned || {};
    for (const l of state.ledgers) {
      if (!l.budget) continue;
      const used = ledgerSpent(l, cs);
      const ratio = used / l.budget;
      const key = l.id + '@' + cs;
      const prev = state.settings.ledgerWarned[key] || 0;
      const level = ratio >= 1 ? 2 : ratio >= .8 ? 1 : 0;
      if (level > prev) {
        state.settings.ledgerWarned[key] = level;
        addMsg('bot', level === 2
          ? `「${catName(l.categoryId)}」本期额度已用完（${money(used)} / ${money(l.budget)}），先缓缓～`
          : `「${catName(l.categoryId)}」本期已用 ${Math.round(ratio * 100)}%，额度还剩 ${money(l.budget - used)} 元。`);
      }
    }
  }

  function addRecords(items) {
    const ids = [];
    for (const it of items) {
      // 兜底：金额必须是正数，避免 AI /识别异常时写进 0 元或无效记录
      if (!it || typeof it !== 'object') continue;
      const raw = Number(it.amount);
      const amount = roundMoney(raw);
      if (!Number.isFinite(raw) || !Number.isFinite(amount) || amount <= 0) continue;
      const type = it.type === 'income' ? 'income' : 'expense';
      const transfer = !!it.transfer;
      let categoryId = null;
      if (type === 'expense' && !transfer) categoryId = CATEGORY_MAP[it.categoryId] && !CATEGORY_MAP[it.categoryId].system ? it.categoryId : UNCATEGORIZED.id;
      const ledger = type === 'expense' && !transfer && categoryId ? ledgerOf(categoryId) : null;
      const note = clipNote(it.note);
      const date = Parser.isValidDate(it.date) ? it.date : todayStr();
      const incomeCat = type === 'income' ? (INCOME_CAT_NAMES.includes(it.incomeCat) ? it.incomeCat : matchIncomeCat(note)) : null;
      const r = { id: uid(), type, amount, categoryId, ledgerId: ledger?.id || null, note, date, createdAt: Date.now(), incomeCat };
      if (transfer) r.transfer = true;
      state.records.push(r);
      ids.push(r.id);
    }
    checkLedgerWarn();
    save();
    return ids;
  }

  function undoLast() {
    const a = state.lastAction;
    if (a && a.type === 'add') {
      const removed = state.records.filter(r => a.recordIds.includes(r.id));
      state.records = state.records.filter(r => !a.recordIds.includes(r.id));
      state.lastAction = null; save();
      settlePiggy();
      addMsg('bot', `已撤销 ${removed.length} 笔记录。`);
      if (typeof refreshQuickPresets === 'function') refreshQuickPresets();
    } else addMsg('bot', '没有可撤销的记录了。');
  }

  function renderPendingImages() {
    const box = $('#chat-attachments');
    box.innerHTML = '';
    box.classList.toggle('has-images', ui.pendingImages.length > 0);
    const row = document.createElement('div'); row.className = 'pending-row';
    ui.pendingImages.forEach((src, idx) => {
      const item = document.createElement('div'); item.className = 'pending-image';
      const img = document.createElement('img'); img.src = src; img.alt = '待发送图片';
      const del = document.createElement('button'); del.textContent = '×'; del.setAttribute('aria-label', '移除图片');
      del.onclick = () => { ui.pendingImages.splice(idx, 1); renderPendingImages(); syncSendBtn(); };
      item.appendChild(img); item.appendChild(del); row.appendChild(item);
    });
    box.appendChild(row);
    // 可选：图片只用于本次 AI 识别，不保存到聊天记录
    if (ui.pendingImages.length) {
      const opt = document.createElement('button');
      opt.type = 'button';
      opt.className = 'no-save-toggle' + (ui.imageNoSave ? ' on' : '');
      opt.innerHTML = '<span class="nst-box"></span>识别后不保存';
      opt.title = '开启后图片只发给 AI 识别，不保存到聊天记录（需开启 AI）';
      opt.onclick = () => { ui.imageNoSave = !ui.imageNoSave; renderPendingImages(); };
      box.appendChild(opt);
    }
  }
  function chatImageTargetSize(w, h, maxSide) {
    const max = maxSide || CHAT_IMAGE_MAX_SIDE;
    const scale = Math.min(1, max / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
  }
  function encodeChatImage(canvas) {
    const webp = canvas.toDataURL('image/webp', CHAT_IMAGE_QUALITY);
    if (/^data:image\/webp;base64,/.test(webp)) return webp;
    return canvas.toDataURL('image/jpeg', CHAT_IMAGE_QUALITY);
  }
  function compressChatImage(file) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) { reject(new Error('type')); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('image'));
        img.onload = () => {
          const size = chatImageTargetSize(img.width, img.height);
          const canvas = document.createElement('canvas');
          canvas.width = size.width;
          canvas.height = size.height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFF'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(encodeChatImage(canvas));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  async function addChatImages(files) {
    const remain = 3 - ui.pendingImages.length;
    if (remain <= 0) { toast('一次最多发送 3 张图片'); return; }
    const list = [...files].slice(0, remain);
    if (files.length > remain) toast('一次最多发送 3 张图片');
    $('#btn-chat-image').disabled = true;
    try {
      for (const file of list) {
        try { ui.pendingImages.push(await compressChatImage(file)); renderPendingImages(); }
        catch (e) { toast('有图片无法读取，请换一张试试'); }
      }
    } finally {
      $('#btn-chat-image').disabled = false; $('#chat-image-input').value = ''; syncSendBtn();
    }
  }
  function openImageViewer(src) {
    openModal(`<div class="modal-mask"><div class="modal"><h2>查看图片</h2><img id="chat-image-view" alt="聊天图片大图" style="width:100%;max-height:68vh;object-fit:contain;border-radius:16px;background:var(--bg)"><div class="modal-btns"><button class="btn-primary" id="image-view-close">关闭</button></div></div></div>`);
    $('#chat-image-view').src = src; $('#image-view-close').onclick = closeModal;
  }

  async function sendChat() {
    const input = $('#chat-input');
    const text = input.value.trim();
    const images = ui.pendingImages.slice();
    if (!text && !images.length) return;
    const quickModeAtSend = !!(ui.quick && ui.quick.mode === 'amounts');
    // 快捷预设金额模式：纯金额直接按当前选中分类/收入记账；非法金额提示并保留输入；完整聊天句仍走原解析
    if (text && !images.length && quickModeAtSend && typeof quickLooksLikeAmountInput === 'function' && typeof quickParseCustomAmount === 'function') {
      if (quickLooksLikeAmountInput(text)) {
        const amt = quickParseCustomAmount(text);
        if (!amt) { toast('请输入金额，如 15'); if (typeof syncSendBtn === 'function') syncSendBtn(); return; }
        input.value = '';
        if (typeof syncSendBtn === 'function') syncSendBtn();
        quickRecordFromPreset(amt, null);
        return;
      }
    }
    const ai = state.settings.ai;
    const aiOn = ai.enabled && ai.baseUrl && ai.apiKey && ai.model;
    // “识别后不保存”时图片没有去处：未开 AI 就不发送，提示用户
    const noSave = images.length > 0 && ui.imageNoSave;
    if (noSave && !aiOn) { toast('未开启 AI 时图片只能保存到聊天记录；请关闭“识别后不保存”再发送'); return; }
    input.value = '';
    ui.pendingImages = []; ui.imageNoSave = false; renderPendingImages(); syncSendBtn();
    // 保存图片：写入 IndexedDB，消息里只存 id；写失败的降级为 dataURL 直存
    let imageIds = null, savedImages = null;
    if (images.length && !noSave) {
      const stored = await storeChatImages(images);
      imageIds = stored.imageIds.length ? stored.imageIds : null;
      savedImages = stored.fallbackImages.length ? stored.fallbackImages : null;
    }
    addMsg('user', text, null, null, savedImages, imageIds);
    // 金额模式下改发完整聊天句：发送后复位快捷预设与默认 placeholder，避免残留选中态
    if (text && quickModeAtSend && typeof quickInitialState === 'function') {
      ui.quick = quickInitialState();
      if (typeof renderQuickPresets === 'function') renderQuickPresets(false);
    }
    // 只发图片时，AI 开启则直接分析；未开启则仅保存到聊天记录
    if (!text && images.length) {
      if (aiOn) {
        toast('AI 正在识别图片…');
        try { addMsg('bot', await aiAnswer('请分析这张图片；如果是账单、票据或商品，请提取与记账有关的信息。', images)); }
        catch (e) { addMsg('bot', 'AI 图片分析失败：' + aiErrText(e) + '。请确认当前模型支持图片输入。'); }
      }
      return;
    }
    // 总结、分析和普通问答优先进入 AI，避免“总结一下”里的“一”被误当金额
    if (aiOn && isAiConversation(text)) {
      toast('AI 正在结合账单回答…');
      try { addMsg('bot', await aiAnswer(text, images)); }
      catch (e) { addMsg('bot', 'AI 暂时不可用：' + aiErrText(e)); }
      return;
    }
    // 明确的记账和查询仍由本地处理，不消耗接口
    const local = Parser.parseText(text, { learned: state.learned, userWords: state.catKeywords });
    // 只提到大类名（如“餐饮”“宠物”）不算明确查询：AI 开着就交给 AI，避免回成 0 元或误记
    if (aiOn && local.kind === 'query' && !local.explicit) {
      toast('AI 正在结合账单回答…');
      try { addMsg('bot', await aiAnswer(text, images)); }
      catch (e) { addMsg('bot', 'AI 暂时不可用：' + aiErrText(e)); }
      return;
    }
    let result = local;
    if (local.kind === 'invalid' && aiOn) {
      toast('本地没看懂，AI 识别中…');
      try { result = await aiParse(text, images); }
      catch (e) {
        if (e.message === 'empty') {
          toast('AI 回答中…');
          try { addMsg('bot', await aiAnswer(text, images)); return; }
          catch (e2) { addMsg('bot', 'AI 暂时不可用：' + aiErrText(e2)); return; }
        }
        toast('AI 不可用（' + aiErrText(e) + '），已用本地识别');
        result = local;
      }
    }
    handleResult(result, text);
  }

  function handleResult(result, rawText) {
    switch (result.kind) {
      case 'help':
        addMsg('bot', '用法：\n· 记支出：午饭 15 / 打车 18.5 / 昨天买菜 60\n· 记收入：工资 8000\n· 一次多笔：午饭 15，奶茶 8\n· 撤销：发“撤销”\n· 改上一笔：上一笔改成 28 / 上一笔算水果\n· 查询：查餐饮 / 总览');
        break;
      case 'undo': undoLast(); break;
      case 'modify': {
        const r = state.records[state.records.length - 1];
        if (!r) { addMsg('bot', '还没有记录可修改。'); break; }
        if (isTransfer(r)) { addMsg('bot', '储蓄罐转账流水不能在这里修改，请到储蓄罐页操作。'); break; }
        const newAmount = result.amount === null ? NaN : roundMoney(result.amount);
        if (Number.isFinite(newAmount) && newAmount > 0) r.amount = newAmount;
        if (result.incomeCat && r.type === 'income') r.incomeCat = result.incomeCat;
        if (result.categoryId && r.type === 'expense') {
          r.categoryId = result.categoryId;
          r.ledgerId = ledgerOf(result.categoryId)?.id || null;
        }
        if (Parser.isValidDate(result.date)) r.date = result.date;
        save();
        settlePiggy();
        addMsg('bot', '已修改成：', [{ label: '好的', action: 'none' }], [r.id]);
        break;
      }
      case 'query': {
        const recs = cycleRecords(currentCycle());
        if (!result.categoryId) {
          const exp = sum(recs, 'expense'), inc = sum(recs, 'income'), budget = totalBudget();
          let t = `本期（${cycleLabel(currentCycle())}）\n支出 ${money(exp)} 元 · 收入 ${money(inc)} 元\n本期结余 ${money(cycleBalance(currentCycle()))} 元`;
          t += budget > 0 ? `\n子账本额度合计 ${money(budget)} 元（只是分配上限，不影响结余）` : '\n还没设子账本额度，点账本页“+ 添加”设置';
          addMsg('bot', t);
        } else {
          const cr = recs.filter(r => r.categoryId === result.categoryId && r.type === 'expense');
          const s = cr.reduce((x, r) => x + r.amount, 0);
          if (!cr.length) addMsg('bot', `本期「${catName(result.categoryId)}」还没有支出记录。`);
          else addMsg('bot', `本期「${catName(result.categoryId)}」共 ${cr.length} 笔，支出 ${money(s)} 元。`);
        }
        break;
      }
      case 'records': {
        const ok = [], pending = [];
        for (const it of result.items) {
          if (it.type === 'expense' && !it.categoryId) pending.push(it); else ok.push(it);
        }
        if (ok.length) {
          const ids = addRecords(ok);
          state.lastAction = { type: 'add', recordIds: ids }; save();
          replyRecords(ids);
        }
        for (const it of pending) askCategory(it, rawText);
        if (!ok.length && !pending.length) addMsg('bot', '没识别到有效金额，试试“午饭 15”这样写。');
        if (ok.length && typeof refreshQuickPresets === 'function') refreshQuickPresets();
        break;
      }
      case 'invalid': addMsg('bot', '没看懂这笔。可以写“午饭 15”“打车 18.5”，或发“帮助”看用法。'); break;
      default: addMsg('bot', '试试这样：午饭 15、打车 18.5、工资 8000');
    }
  }

  function askCategory(item, rawText) {
    const cands = (item.candidates || []).filter(cid => CATEGORY_MAP[cid] && !CATEGORY_MAP[cid].system);
    const actions = (cands.length ? cands : frequentCatIds(6)).map(cid => ({ label: catName(cid), action: 'pickCategory', data: { categoryId: cid, item } }));
    actions.push({ label: cands.length ? '其他大类…' : '全部大类…', action: 'pickCategoryAll', data: { item } });
    addMsg('bot', `“${item.note || rawText}” ${money(item.amount)} 元，算哪个大类？`, actions);
  }
  // 没识别出候选时，给用户最常用的几个大类
  function frequentCatIds(n) {
    const count = {};
    for (const r of state.records) if (r.type === 'expense' && CATEGORY_MAP[r.categoryId] && !CATEGORY_MAP[r.categoryId].system) count[r.categoryId] = (count[r.categoryId] || 0) + 1;
    return CATEGORIES.filter(c => !c.system).map(c => c.id).sort((a, b) => (count[b] || 0) - (count[a] || 0)).slice(0, n);
  }

  // ---------- 内置 STT 配置（阿里云智能语音交互 NLS，录音文件识别极速版 FlashRecognizer） ----------
  // 用户无需在设置里填写任何 STT 接口/密钥。以下仅做轻量混淆（分段 XOR + Base64），只防 casual 浏览，
  // 不是强加密；前端包可被拆包/逆向是已知取舍，切勿将明文凭证写入报告/日志/提示/提交信息。
  // 维护方式：用 `node tools/stt-protect.js "<值>"` 生成分段数组替换下面 STT_BUILTIN_OBF 对应项；
  // 当前已内置 NLS AccessKey ID/Secret；AppKey 尚未提供（为空，需在阿里云智能语音交互控制台创建项目后填入编码分段）。
  const STT_OBF_KEY = [0x5A, 0x9C, 0x33, 0xE1, 0x7B, 0x42, 0xD4, 0x18];
  const STT_BUILTIN_OBF = {
    akId: ["PfpL6Ak=","eLcTdYM=","N/5GvDw=","tItu7xU=","uYlWtQ=="],
    akSecret: ["Pp1l9F8=","fvITQb4=","Jctvjy0=","y6lUySs=","+p185+g=","IKFdp/0="],
    appKey: []
  };
  const STT_BUILTIN_META = {
    provider: 'aliyun-nls',
    region: 'cn-shanghai',
    tokenEndpoint: 'https://nls-meta.cn-shanghai.aliyuncs.com/',
    recognizerEndpoint: 'https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/FlashRecognizer',
    format: 'wav',
    sampleRate: 16000
  };
  function sttObfMask(i) { return STT_OBF_KEY[i % STT_OBF_KEY.length] ^ ((i * 7 + 0x2B) & 0xFF); }
  function sttEncodeBuiltin(value) {
    const s = String(value == null ? '' : value);
    const bytes = [];
    for (let i = 0; i < s.length; i++) bytes.push((s.charCodeAt(i) & 0xFF) ^ sttObfMask(i));
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 5) chunks.push(btoa(String.fromCharCode.apply(null, bytes.slice(i, i + 5))));
    return chunks;
  }
  function sttDecodeBuiltin(chunks) {
    const list = Array.isArray(chunks) ? chunks : [];
    const bytes = [];
    for (const c of list) {
      let raw;
      try { raw = atob(String(c || '')); } catch (e) { return ''; }
      for (let i = 0; i < raw.length; i++) bytes.push(raw.charCodeAt(i));
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] ^ sttObfMask(i));
    return out;
  }
  function sttBuiltinConfig() {
    return {
      provider: STT_BUILTIN_META.provider,
      region: STT_BUILTIN_META.region,
      tokenEndpoint: STT_BUILTIN_META.tokenEndpoint,
      recognizerEndpoint: STT_BUILTIN_META.recognizerEndpoint,
      format: STT_BUILTIN_META.format,
      sampleRate: STT_BUILTIN_META.sampleRate,
      accessKeyId: sttDecodeBuiltin(STT_BUILTIN_OBF.akId),
      accessKeySecret: sttDecodeBuiltin(STT_BUILTIN_OBF.akSecret),
      appKey: sttDecodeBuiltin(STT_BUILTIN_OBF.appKey)
    };
  }
  function sttBuiltinMissing(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : sttBuiltinConfig();
    const missing = [];
    if (!String(c.accessKeyId || '').trim()) missing.push('accessKeyId');
    if (!String(c.accessKeySecret || '').trim()) missing.push('accessKeySecret');
    if (!String(c.appKey || '').trim()) missing.push('appKey');
    if (!String(c.tokenEndpoint || '').trim()) missing.push('tokenEndpoint');
    if (!String(c.recognizerEndpoint || '').trim()) missing.push('recognizerEndpoint');
    return missing;
  }
  function sttBuiltinValidate(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : sttBuiltinConfig();
    const missing = sttBuiltinMissing(c);
    if (missing.length) return { ok: false, code: 'missing_' + missing[0], missing, message: '语音识别服务暂不可用，请稍后再试' };
    if (!/^https:\/\//i.test(String(c.tokenEndpoint || '')) || !/^https:\/\//i.test(String(c.recognizerEndpoint || ''))) {
      return { ok: false, code: 'bad_endpoint', missing, message: '语音识别服务暂不可用，请稍后再试' };
    }
    return { ok: true, code: 'ok', missing: [], message: 'ok' };
  }

  // ---------- 账本页 ----------
  function renderLedger() {
    const cs = activeCycle();
    const recs = cycleRecords(cs);
    const exp = sum(recs, 'expense'), inc = sum(recs, 'income');
    const budget = totalBudget();
    const isCurrent = cs === currentCycle();
    const cyclePrefix = isCurrent ? '本期' : '历史';
    const cycleRange = cycleLabel(cs).replace(/\s*–\s*/g, '–');
    const btnCycle = $('#btn-cycle');
    btnCycle.innerHTML = `<span class="cycle-prefix">${cyclePrefix}</span><span class="cycle-range">${cycleRange}</span><span class="cycle-arrow" aria-hidden="true">▾</span>`;
    btnCycle.setAttribute('aria-label', `${cyclePrefix} ${cycleRange}，点击切换周期`);

    // 结余 = 首期期初余额 + 本期收入 − 本期支出（子账本额度只是上限，不加钱）
    const balance = cycleBalance(cs);
    const hide = state.settings.hideBalance;
    $('#total-card').innerHTML = `
      <div class="paw-deco">${UI.paw}</div>
      <div class="label">本期结余 <button id="btn-eye">${uiIcon(hide ? 'eyeOff' : 'eye', 20)}</button></div>
      <div class="balance">${hide ? '****' : money(balance)}</div>
      <div class="row"><span>支出 <b>${hide ? '**' : money(exp)}</b></span><span>收入 <b>${hide ? '**' : money(inc)}</b></span></div>
      <button class="stats-btn" id="btn-stats">${uiIcon('stats', 12)} 统计</button>`;
    $('#btn-eye').onclick = () => { state.settings.hideBalance = !hide; save(); renderLedger(); };
    $('#btn-stats').onclick = () => show('stats');

    // 今日可用：本期剩余 ÷ 剩余天数（含今天）
    const dc = $('#daily-card');
    {
      const end = cycleEnd(cs);
      const totalDays = Math.round((new Date(end) - new Date(cs)) / 86400000) + 1;
      const passed = Math.min(totalDays, Math.max(1, Math.round((new Date(todayStr()) - new Date(cs)) / 86400000) + 1));
      const remainDays = Math.max(1, totalDays - passed + 1);
      const daily = Math.max(0, balance) / remainDays;
      // 进度条 = 本月已用金额占可花总额（期初+本期收入）的比例
      const avail = cycleBase(cs) + inc;
      const usedPct = avail > 0 ? Math.min(100, exp / avail * 100) : (exp > 0 ? 100 : 0);
      // 进度条可选：显示已用多少 / 还剩多少（预算管理里切换）
      const pct = state.settings.progressMode === 'remain' ? Math.max(0, 100 - usedPct) : usedPct;
      dc.innerHTML = `<div>今日可用<span class="big ${balance < 0 ? 'over' : ''}">${hide ? '****' : money(daily)}</span><button class="mini-btn" style="float:right" id="btn-budget-mgr">预算管理</button></div>
        <div class="progress"><div style="width:${pct}%"></div><span class="paw-marker" style="left:${Math.min(97, pct)}%">${UI.paw}</span></div>
        <div class="sub ${balance < 0 ? 'over' : ''}">本期剩余 <b>${hide ? '**' : money(balance)}</b>${balance < 0 ? '（已超支）' : ''} · 还剩 ${remainDays} 天</div>`;
      $('#btn-budget-mgr').onclick = () => show('budget');
    }

    // 提示条（可花总额 = 首期期初 + 本期收入；子账本额度不是钱，不再拿来兜底）
    const tip = $('#tip-card');
    const spendable = cycleBase(cs) + inc;
    if (spendable > 0 && state.settings.tipDismissed !== cs) {
      const pct = Math.max(0, Math.min(100, balance / spendable * 100));
      const word = balance < 0 ? '先缓缓吧。' : pct > 60 ? '节奏不错，继续保持！' : pct > 30 ? '进度过半，后面稍微收着点。' : pct > 0 ? '剩余不多了，注意控制花销。' : '本期已经用完，后面要省着点。';
      tip.style.display = '';
      tip.innerHTML = (balance < 0
        ? `本期已超支 <b>${money(-balance)} 元</b>，${word}`
        : `本期结余还剩 <b>${pct.toFixed(2)}%</b>，${word}`) + '<button class="close" id="tip-close">×</button>';
      $('#tip-close').onclick = () => { state.settings.tipDismissed = cs; save(); tip.style.display = 'none'; };
    } else tip.style.display = 'none';
    settlePiggy();

    // 子账本
    const sl = $('#subledger-list');
    if (!state.ledgers.length) {
      sl.innerHTML = `<div class="empty-hint">还没有子账本。点上方“+ 添加”，从餐饮、水果、交通等大类里挑一个，设好额度；之后记这个大类就自动归到它。没建子账本的大类直接扣总账。</div>`;
    } else {
      sl.innerHTML = state.ledgers.map(l => {
        const spent = ledgerSpent(l, cs);
        const leftL = (Number(l.budget) || 0) - spent;
        const pct = l.budget > 0 ? Math.min(100, spent / l.budget * 100) : 0;
        return `<div class="subledger-card" data-ledger="${esc(l.id)}">
          <div class="head">${catIconSvg(l.categoryId, 40)}
            <div><div class="name">${esc(l.name || catName(l.categoryId))}</div>
            <div style="font-size:12px;color:var(--text2);margin-top:3px">已花 ${money(spent)}${l.budget > 0 ? ` / ${money(l.budget)}` : ''}</div></div>
            <div class="nums">${l.budget > 0 ? `剩余<br><b class="${leftL < 0 ? 'over' : ''}">${money(leftL)}</b>` : `<b>${money(spent)}</b>`}</div></div>
          ${l.budget > 0 ? `<div class="progress"><div style="width:${pct}%;${leftL < 0 ? 'background:var(--danger)' : ''}"></div></div>` : ''}</div>`;
      }).join('');
      $$('#subledger-list .subledger-card').forEach(el => el.onclick = () => openLedgerModal(null, el.dataset.ledger));
    }

    renderFlow(recs);
  }

  function renderFlow(recs) {
    const q = ui.flowSearch.trim().toLowerCase();
    let list = [...recs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (q) list = list.filter(r => (r.note || '').toLowerCase().includes(q) || catName(r.categoryId).includes(q) || String(r.amount).includes(q) || (q === '收入' && r.type === 'income'));
    const groups = {};
    for (const r of list) (groups[r.date] = groups[r.date] || []).push(r);
    const days = Object.keys(groups).sort().reverse().slice(0, 100);
    const today = todayStr();
    const weekCn = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    $('#flow-list').innerHTML = days.length ? days.map(d => {
      const items = groups[d];
      const dayExp = items.filter(r => r.type === 'expense').reduce((s, r) => s + r.amount, 0);
      const dayInc = items.filter(r => r.type === 'income').reduce((s, r) => s + r.amount, 0);
      const wd = weekCn[new Date(d + 'T00:00:00').getDay()];
      const title = d === today ? `今天${+d.slice(5, 7)}月${+d.slice(8)}日` : `${+d.slice(5, 7)}月${+d.slice(8)}日`;
      return `<div class="flow-day">
        <div class="flow-day-head"><span class="date" data-day="${d}"><span class="hl">${title}</span> <span>(${wd}) ›</span></span><span class="sum">${dayExp ? `支出:${money(dayExp)}` : ''}${dayInc ? ` 收入:${money(dayInc)}` : ''}</span></div>
        ${items.map(r => `<div class="flow-item" data-id="${esc(r.id)}">${r.type === 'income' ? iconSvg('income', 42) : catIconSvg(r.categoryId, 42)}
          <div class="info"><div class="cat">${isTransfer(r) ? `储蓄罐转账 <span class="transfer-tag">转账</span>` : r.type === 'income' ? esc(r.incomeCat || '收入') : esc(catName(r.categoryId))}</div><div class="note">${esc(r.note) || r.date}</div></div>
          <div class="amt ${r.type === 'income' ? 'income' : ''}">${r.type === 'income' ? '+' : '-'}${money(r.amount)}</div></div>`).join('')}</div>`;
    }).join('') : `<div class="empty-hint">${q ? '没有匹配的流水。' : '这个周期还没有记录，回记账页点快捷分类或发一句“午饭 15”试试。'}</div>`;
    $$('#flow-list .flow-item').forEach(el => el.onclick = () => openRecordModal(state.records.find(r => r.id === el.dataset.id)));
    $$('#flow-list .flow-day-head .date').forEach(el => el.onclick = () => { ui.flowSearch = el.dataset.day; $('#flow-search').value = el.dataset.day; renderFlow(cycleRecords(activeCycle())); });
  }

  // ---------- 记账页快捷预设：收入固定最左 + 支出分类按使用频率排序 + 预设金额一键记账 ----------
  const QUICK_AMOUNTS = [5, 10, 20, 30, 50, 100];
  const QUICK_PINNED_ORDER = ['dining', 'social']; // 默认：餐饮第一、人情第二，其余按分类默认顺序
  const QUICK_DEFAULT_PLACEHOLDER = '记一笔，如：午饭 15';
  const QUICK_INCOME_PLACEHOLDERS = ['今天小金库又进了多少呢？', '这笔收入到账了多少？', '收入多少？填个数字吧'];
  const QUICK_CAT_PLACEHOLDERS = [
    name => `${name}这笔花了多少？`,
    name => `自定义${name}的开销吧`,
    name => `这次${name}花掉多少呢？`
  ];
  let quickResetTimer = null;
  let quickPlaceholderSeq = 0;

  function quickInitialState() { return { mode: 'cats', type: 'expense', categoryId: null }; }
  function quickDefaultCategories(categories) {
    const list = (categories || CATEGORIES).filter(c => c && !c.system);
    const out = [];
    for (const id of QUICK_PINNED_ORDER) { const c = list.find(x => x.id === id); if (c) out.push(c); }
    for (const c of list) if (!out.includes(c)) out.push(c);
    return out;
  }
  // 频率直接从 records 推导（不改 state schema，历史/导入数据天然兼容）：只统计普通支出，排除转账/收入/未分类
  function quickPresetCategories(records, categories) {
    const order = quickDefaultCategories(categories);
    const counts = {};
    for (const r of records || []) {
      if (!r || r.type !== 'expense' || isTransfer(r) || !r.categoryId) continue;
      counts[r.categoryId] = (counts[r.categoryId] || 0) + 1;
    }
    return order.map((c, idx) => ({ c, idx, count: counts[c.id] || 0 }))
      .sort((a, b) => (b.count - a.count) || (a.idx - b.idx))
      .map(x => x.c);
  }
  function quickPresetSelectCategory(st, categoryId, categories) {
    const c = (categories || CATEGORIES).find(x => x.id === categoryId);
    if (!c || c.system) return st;
    return { mode: 'amounts', type: 'expense', categoryId: c.id };
  }
  function quickPresetSelectIncome(st) { return { mode: 'amounts', type: 'income', categoryId: null }; }
  // 点击分类/收入：已选中的再次点击收回分类列表；未选中则进入对应金额模式（含收入↔分类互切）
  function quickPresetClickCategory(st, categoryId, categories) {
    if (st && st.mode === 'amounts' && st.type === 'expense' && st.categoryId === categoryId) return quickInitialState();
    return quickPresetSelectCategory(st, categoryId, categories);
  }
  function quickPresetClickIncome(st) {
    if (st && st.mode === 'amounts' && st.type === 'income') return quickInitialState();
    return quickPresetSelectIncome(st);
  }
  // 生成传给 addRecords 的记录载荷；分类/金额非法返回 null，不绕过 addRecords/normalize/储蓄罐对账
  function quickPresetRecord(st, amount, date) {
    const raw = Number(amount);
    const amt = roundMoney(raw);
    if (!st || !Number.isFinite(raw) || !(amt > 0)) return null;
    const day = Parser.isValidDate(date) ? date : todayStr();
    if (st.type === 'income') return { type: 'income', amount: amt, incomeCat: '其他', date: day, note: '' };
    const c = st.categoryId ? CATEGORY_MAP[st.categoryId] : null;
    if (!c || c.system) return null;
    return { type: 'expense', amount: amt, categoryId: c.id, date: day, note: '' };
  }
  // 动态输入框提示：默认/收回时用通用提示；金额模式按分类/收入给自然文案并轮换
  function quickPlaceholder(st, variant) {
    if (!st || st.mode !== 'amounts') return QUICK_DEFAULT_PLACEHOLDER;
    const v = Math.abs(Math.floor(Number(variant) || 0));
    if (st.type === 'income') return QUICK_INCOME_PLACEHOLDERS[v % QUICK_INCOME_PLACEHOLDERS.length];
    const c = st.categoryId ? CATEGORY_MAP[st.categoryId] : null;
    if (!c || c.system) return QUICK_DEFAULT_PLACEHOLDER;
    return QUICK_CAT_PLACEHOLDERS[v % QUICK_CAT_PLACEHOLDERS.length](c.name);
  }
  function quickCatPlaceholderOffset(categoryId) {
    let h = 0;
    for (const ch of String(categoryId || '')) h = (h + ch.charCodeAt(0)) % 3;
    return h;
  }
  function quickPlaceholderVariant(st) {
    if (!st || st.mode !== 'amounts') return 0;
    return quickPlaceholderSeq + (st.type === 'expense' ? quickCatPlaceholderOffset(st.categoryId) : 0);
  }
  function syncQuickPlaceholder() {
    if (typeof document === 'undefined') return;
    const input = document.getElementById('chat-input');
    if (!input) return;
    const st = ui.quick || quickInitialState();
    input.placeholder = quickPlaceholder(st, quickPlaceholderVariant(st));
  }
  // 自定义金额：支持 15 / 18.5 / ¥20 / 20元 / 1,200 / .5；拒绝 0、负数、超过两位小数、非数字
  function quickParseCustomAmount(text) {
    let s = String(text ?? '').trim();
    if (!s) return null;
    s = s.replace(/^[¥￥]\s*/, '').replace(/\s*(?:元|块)\s*$/, '').trim();
    if (!s || /^[+-]/.test(s)) return null;
    if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, '');
    else if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(s)) return null;
    const n = roundMoney(parseFloat(s));
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  // 金额模式下判断输入是否属于“金额输入尝试”（含非法数字如 15.555/-5/¥），普通聊天句（如“水果 15”）不拦截
  function quickLooksLikeAmountInput(text) {
    const s = String(text ?? '').trim();
    if (!s) return false;
    return /^[¥￥]?\s*[+-]?[\d.,]+\s*(?:元|块)?$/.test(s) || /^[¥￥]\s*[+-]?[\d.,]*\s*(?:元|块)?$/.test(s);
  }

  // ---- UI 渲染与动画（收入固定块 + 右侧独立可滚动轨道；FLIP + 进出场 opacity/transform） ----
  function quickPrefersReducedMotion() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function quickHost() { return typeof document !== 'undefined' ? document.getElementById('quick-presets') : null; }
  function refreshQuickPresets(animate) {
    if (!quickHost()) return;
    renderQuickPresets(animate !== false);
  }
  function quickCaptureRects(host) {
    const map = new Map();
    host.querySelectorAll('[data-qp-key]:not(.qp-ghost)').forEach(el => {
      const r = el.getBoundingClientRect();
      map.set(el.dataset.qpKey, { left: r.left, top: r.top, width: r.width, height: r.height, html: el.outerHTML });
    });
    return map;
  }
  function renderQuickPresets(animate) {
    const host = quickHost();
    if (!host) return;
    const reduced = quickPrefersReducedMotion();
    const doAnim = animate !== false && !reduced;
    const prev = doAnim ? quickCaptureRects(host) : null;
    const prevRailEl = host.querySelector('.qp-rail');
    const prevRailScroll = prevRailEl ? prevRailEl.scrollLeft : 0;
    if (!ui.quick) ui.quick = quickInitialState();
    const st = ui.quick;
    const cats = quickPresetCategories(state.records, CATEGORIES);
    const keys = new Set(['income']);
    const railParts = [];
    const add = (key, html) => { keys.add(key); railParts.push(html); };
    const incomeOn = st.mode === 'amounts' && st.type === 'income';
    const incomeHtml = `<button type="button" class="qp-chip qp-income${incomeOn ? ' on' : ''}" data-qp-key="income" data-qp="income" aria-pressed="${incomeOn}">${iconSvg('income', 18)}<span>收入</span></button>`;
    if (st.mode === 'cats') {
      cats.forEach((c, i) => add('cat:' + c.id, `<button type="button" class="qp-chip qp-cat" style="--qp-i:${i}" data-qp-key="cat:${esc(c.id)}" data-qp="cat" data-cat="${esc(c.id)}">${catIconSvg(c, 20)}<span>${esc(c.name)}</span></button>`));
    } else {
      if (st.type === 'expense') {
        const c = catOf(st.categoryId);
        add('cat:' + c.id, `<button type="button" class="qp-chip qp-cat on" data-qp-key="cat:${esc(c.id)}" data-qp="back" data-cat="${esc(c.id)}" title="返回分类列表" aria-label="${esc(c.name)}，点击返回分类列表">${catIconSvg(c, 20)}<span>${esc(c.name)}</span></button>`);
        railParts.push('<span class="qp-sep qp-sep-soft" aria-hidden="true"></span>');
      }
      QUICK_AMOUNTS.forEach((amt, i) => add('amt:' + amt, `<button type="button" class="qp-chip qp-amt" style="--qp-i:${i}" data-qp-key="amt:${amt}" data-qp="amt" data-amt="${amt}" aria-label="记 ${amt} 元">¥${amt}</button>`));
    }
    host.innerHTML = incomeHtml + '<span class="qp-sep" aria-hidden="true"></span><div class="qp-rail" id="quick-rail">' + railParts.join('') + '</div>';
    const railEl = host.querySelector('.qp-rail');
    if (railEl) railEl.scrollLeft = 0;
    host.querySelectorAll('[data-qp]').forEach(btn => {
      btn.onclick = () => onQuickPresetClick(btn);
      // 点预设不抢输入框焦点，已聚焦时键盘保持打开、不丢焦点（也不主动弹键盘）
      btn.onmousedown = e => e.preventDefault();
    });
    if (doAnim) {
      // 离场标签做短暂 ghost 淡出（限定在右侧轨道内，收入固定块不参与）
      const ghosts = [];
      prev.forEach((old, key) => { if (!keys.has(key)) ghosts.push(old); });
      if (railEl && ghosts.length) {
        const rRect = railEl.getBoundingClientRect();
        const frag = document.createDocumentFragment();
        ghosts.forEach(old => {
          const wrap = document.createElement('div');
          wrap.innerHTML = old.html;
          const el = wrap.firstElementChild;
          if (!el) return;
          el.classList.add('qp-ghost');
          el.style.left = (old.left - rRect.left + prevRailScroll) + 'px';
          el.style.top = (old.top - rRect.top) + 'px';
          el.style.width = old.width + 'px';
          el.style.height = old.height + 'px';
          el.style.margin = '0';
          frag.appendChild(el);
        });
        railEl.appendChild(frag);
        requestAnimationFrame(() => { if (railEl.isConnected) railEl.querySelectorAll('.qp-ghost').forEach(el => el.classList.add('out')); });
        setTimeout(() => { if (railEl.isConnected) railEl.querySelectorAll('.qp-ghost').forEach(el => el.remove()); }, 220);
      }
      host.querySelectorAll('[data-qp-key]:not(.qp-ghost)').forEach(el => {
        const key = el.dataset.qpKey, old = prev.get(key);
        if (old) {
          const now = el.getBoundingClientRect();
          const dx = old.left - now.left, dy = old.top - now.top;
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
            el.style.transition = 'none';
            el.style.transform = `translate(${dx}px, ${dy}px)`;
            el.getBoundingClientRect();
            requestAnimationFrame(() => {
              if (!el.isConnected) return;
              el.style.transition = 'transform .26s cubic-bezier(.2,.7,.25,1)';
              el.style.transform = '';
              setTimeout(() => { if (el.isConnected) el.style.transition = ''; }, 290);
            });
          }
        } else {
          el.classList.add('qp-enter');
          setTimeout(() => { if (el.isConnected) el.classList.remove('qp-enter'); }, 520);
        }
      });
    }
    syncQuickPlaceholder();
  }
  function onQuickPresetClick(btn) {
    const kind = btn.dataset.qp;
    const st = ui.quick || quickInitialState();
    if (kind === 'cat') {
      const next = quickPresetClickCategory(st, btn.dataset.cat, CATEGORIES);
      if (next === st) return;
      if (next.mode === 'amounts' && !(st.mode === 'amounts' && st.type === 'expense' && st.categoryId === next.categoryId)) quickPlaceholderSeq++;
      ui.quick = next; haptic(next.mode === 'cats' ? 12 : 18); renderQuickPresets(true);
    } else if (kind === 'income') {
      const next = quickPresetClickIncome(st);
      if (next === st) return;
      if (next.mode === 'amounts' && !(st.mode === 'amounts' && st.type === 'income')) quickPlaceholderSeq++;
      ui.quick = next; haptic(next.mode === 'cats' ? 12 : 18); renderQuickPresets(true);
    } else if (kind === 'back') {
      ui.quick = quickInitialState(); haptic(12); renderQuickPresets(true);
    } else if (kind === 'amt') {
      quickRecordFromPreset(Number(btn.dataset.amt), btn);
    }
  }
  function quickRecordFromPreset(amount, btn) {
    const st = ui.quick || quickInitialState();
    const payload = quickPresetRecord(st, amount, todayStr());
    if (!payload) { toast('先选一个分类'); return; }
    const ids = addRecords([payload]);
    if (!ids || !ids.length) { toast('金额无效'); return; }
    state.lastAction = { type: 'add', recordIds: ids }; save();
    haptic(25);
    if (btn && btn.isConnected) btn.classList.add('qp-hit');
    replyRecords(ids);
    if (quickResetTimer) clearTimeout(quickResetTimer);
    const reset = () => { quickResetTimer = null; ui.quick = quickInitialState(); renderQuickPresets(true); };
    if (quickPrefersReducedMotion()) reset(); else quickResetTimer = setTimeout(reset, 180);
  }

  // ---------- 记一笔弹层 ----------
  function refreshAfterRecordChange() {
    renderLedger();
    if (typeof refreshQuickPresets === 'function') refreshQuickPresets();
    if (ui.view === 'chat') renderChat();
    else if (ui.view === 'stats') renderStats();
    else if (ui.view === 'piggy') renderPiggy();
  }
  // 转账流水由储蓄罐操作生成，必须和 piggy.logs/total 同步，禁止在流水页直接改删/复制
  function openTransferNotice(record) {
    openModal(`<div class="modal-mask"><div class="modal"><h2>储蓄罐转账</h2>
      <div class="cm-note">这笔是储蓄罐的「${esc(record.note || '转账')}」流水，和储蓄罐余额绑定，不能在流水里直接修改、删除或复制。</div>
      <div class="form-row"><label>金额</label><div class="cm-note">${money(record.amount)} 元 · ${esc(record.date || '')}</div></div>
      <div class="modal-btns"><button class="btn-primary" id="tr-close">知道了</button></div></div></div>`);
    $('#tr-close').onclick = closeModal;
  }
  function openRecordModal(record, type, categoryId) {
    const isEdit = !!record;
    if (isEdit && isTransfer(record)) { openTransferNotice(record); return; }
    type = record?.type || type || 'expense';
    categoryId = CATEGORY_MAP[record?.categoryId] ? record.categoryId : (CATEGORY_MAP[categoryId] ? categoryId : 'dining');
    const html = `<div class="modal-mask"><div class="modal">
      <h2>${isEdit ? '编辑记录' : '记一笔'}</h2>
      <div class="form-row"><div class="seg" id="m-seg">
        <button data-t="expense" class="${type === 'expense' ? 'sel' : ''}">支出</button>
        <button data-t="income" class="${type === 'income' ? 'sel' : ''}">收入</button></div></div>
      <div class="form-row"><label>金额</label><input id="m-amount" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${record ? record.amount : ''}"></div>
      <div class="form-row" id="m-cat-row"><label>大类</label><div class="cat-pick" id="m-cats">
        ${CATEGORIES.map(c => `<button class="quick-cat ${categoryId === c.id ? 'sel' : ''}" data-cat="${esc(c.id)}">${catIconSvg(c, 36)}<span>${esc(c.name)}</span></button>`).join('')}</div></div>
      <div class="form-row" id="m-incat-row"><label>收入分类</label><select id="m-incat">
        ${INCOME_CAT_NAMES.map(n => `<option value="${n}" ${(record?.incomeCat || '其他') === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="form-row"><label>日期</label><input id="m-date" type="date" value="${record?.date || todayStr()}"></div>
      <div class="form-row"><label>备注</label><input id="m-note" type="text" maxlength="${MAX_NOTE_CHARS}" placeholder="选填" value="${esc(record?.note || '')}"></div>
      <div class="modal-btns">
        ${isEdit ? '<button class="btn-danger" id="m-del">删除</button>' : '<button class="btn-ghost" id="m-cancel">取消</button>'}
        ${isEdit ? '<button class="btn-ghost" id="m-dup">再记一笔</button>' : ''}
        <button class="btn-primary" id="m-save">${isEdit ? '保存' : '记上'}</button></div>
    </div></div>`;
    openModal(html);
    let curType = type, curCat = categoryId;
    const syncCat = () => {
      $('#m-cat-row').style.display = curType === 'income' ? 'none' : '';
      $('#m-incat-row').style.display = curType === 'income' ? '' : 'none';
      $$('#m-seg button').forEach(b => b.classList.toggle('sel', b.dataset.t === curType));
    };
    $$('#m-seg button').forEach(b => b.onclick = () => { curType = b.dataset.t; syncCat(); });
    $$('#m-cats .quick-cat').forEach(b => b.onclick = () => { curCat = b.dataset.cat; $$('#m-cats .quick-cat').forEach(x => x.classList.toggle('sel', x === b)); });
    syncCat();
    $('#m-save').onclick = () => {
      const raw = parseFloat($('#m-amount').value);
      const amount = roundMoney(raw);
      if (!Number.isFinite(raw) || !Number.isFinite(amount) || !(amount > 0)) { toast('请输入正确金额'); return; }
      const date = Parser.isValidDate($('#m-date').value) ? $('#m-date').value : todayStr();
      const data = { type: curType, amount, categoryId: curType === 'income' ? null : curCat, date, note: clipNote($('#m-note').value.trim()), incomeCat: curType === 'income' ? $('#m-incat').value : null };
      if (isEdit) {
        Object.assign(record, data, { ledgerId: curType === 'expense' ? ledgerOf(curCat)?.id || null : null });
        if (record.type === 'income') delete record.transfer;
        save(); settlePiggy(); closeModal(); refreshAfterRecordChange(); toast('已保存');
      } else {
        const ids = addRecords([data]);
        state.lastAction = { type: 'add', recordIds: ids }; save();
        settlePiggy(); closeModal(); refreshAfterRecordChange();
        toast('已记一笔', () => { state.records = state.records.filter(r => !ids.includes(r.id)); save(); settlePiggy(); refreshAfterRecordChange(); });
      }
    };
    if (isEdit) $('#m-del').onclick = () => {
      const backup = { ...record };
      state.records = state.records.filter(r => r.id !== record.id);
      save(); settlePiggy(); closeModal(); refreshAfterRecordChange();
      toast('已删除', () => { state.records.push(backup); save(); settlePiggy(); refreshAfterRecordChange(); });
    };
    if (isEdit) $('#m-dup').onclick = () => {
      // 再记一笔同款：分类、金额、备注不变，日期为今天
      const data = { type: record.type, amount: record.amount, categoryId: record.categoryId, incomeCat: record.incomeCat || null, note: record.note, date: todayStr() };
      const ids = addRecords([data]);
      state.lastAction = { type: 'add', recordIds: ids }; save();
      settlePiggy(); closeModal(); refreshAfterRecordChange();
      if (ui.view === 'chat') replyRecords(ids);
      else toast('已记同款一笔', () => { state.records = state.records.filter(r => !ids.includes(r.id)); save(); settlePiggy(); refreshAfterRecordChange(); });
    };
    else $('#m-cancel').onclick = closeModal;
  }

  // ---------- 子账本弹层 ----------
  function openLedgerModal(presetCat, ledgerId) {
    const l = ledgerId ? state.ledgers.find(x => x.id === ledgerId) : null;
    const usedCats = state.ledgers.filter(x => x.id !== ledgerId).map(x => x.categoryId);
    const cats = CATEGORIES.filter(c => !c.system);
    let curCat = l?.categoryId || presetCat || null;
    let kwShown = catWords(curCat).join(',');
    const html = `<div class="modal-mask"><div class="modal">
      <h2>${l ? '子账本设置' : '添加子账本'}</h2>
      <div class="form-row"><label>选择大类（每类最多一个子账本）</label><div class="cat-pick" id="l-cats">
        ${cats.map(c => `<button class="quick-cat ${curCat === c.id ? 'sel' : ''}" data-cat="${esc(c.id)}" ${usedCats.includes(c.id) ? 'disabled style="opacity:.3"' : ''}>${catIconSvg(c, 36)}<span>${esc(c.name)}</span></button>`).join('')}</div></div>
      <div class="form-row"><label>每期额度（元，0 表示不限额度只统计）</label><input id="l-budget" type="number" inputmode="decimal" min="0" step="1" placeholder="如 1500" value="${l ? l.budget : ''}"></div>
      <div class="form-row"><label>自定义识别词（逗号分隔，命中后归到这个大类，优先于内置词库）</label><input id="l-kw" type="text" placeholder="如：拼好饭,公司食堂" value="${esc(kwShown)}"></div>
      <div class="modal-btns">
        ${l ? '<button class="btn-danger" id="l-del">删除账本</button>' : '<button class="btn-ghost" id="l-cancel">取消</button>'}
        <button class="btn-primary" id="l-save">保存</button></div>
      <div style="font-size:12px;color:var(--text2);margin-top:12px">识别词和「分类管理」里这个大类的语料库是同一份。删除账本不会删除流水，已记的账改为只扣总账。</div>
    </div></div>`;
    openModal(html);
    $$('#l-cats .quick-cat').forEach(b => {
      if (b.disabled) return;
      b.onclick = () => {
        curCat = b.dataset.cat;
        $$('#l-cats .quick-cat').forEach(x => x.classList.toggle('sel', x === b));
        // 输入框没动过才换成新大类的词，免得白填
        if ($('#l-kw').value === kwShown) { kwShown = catWords(curCat).join(','); $('#l-kw').value = kwShown; }
      };
    });
    $('#l-save').onclick = () => {
      if (!curCat) { toast('先选一个大类'); return; }
      const rawBudget = parseFloat($('#l-budget').value);
      const budget = Number.isFinite(rawBudget) ? roundMoney(Math.max(0, rawBudget)) : 0;
      if (l) {
        if (curCat !== l.categoryId && state.ledgers.some(x => x.id !== l.id && x.categoryId === curCat)) { toast('该大类已经有一个子账本了'); return; }
        l.categoryId = curCat; // 编辑时允许换大类：真正保存选择，并把新旧分类的流水重新归集
        l.budget = budget;
      } else state.ledgers.push({ id: uid(), categoryId: curCat, budget, keywords: [] });
      // 识别词存进大类语料库，识别时优先于内置词库
      setCatWords(curCat, $('#l-kw').value);
      // 重新归集历史流水：旧分类的记录解除挂靠，新分类的记录全部归到该账本
      const target = ledgerOf(curCat);
      for (const r of state.records) {
        if (r.type !== 'expense' || isTransfer(r) || !target) continue;
        if (r.ledgerId === target.id && r.categoryId !== curCat) r.ledgerId = null;
        if (r.categoryId === curCat) r.ledgerId = target.id;
      }
      // 额度/分类变了，本账本的预警档位清零，下一次记账重新按新额度提醒
      if (target && state.settings.ledgerWarned) for (const k of Object.keys(state.settings.ledgerWarned)) if (k.startsWith(target.id + '@')) delete state.settings.ledgerWarned[k];
      save(); closeModal(); renderLedger(); toast('已保存');
    };
    if (l) $('#l-del').onclick = () => {
      state.ledgers = state.ledgers.filter(x => x.id !== l.id);
      for (const r of state.records) if (r.ledgerId === l.id) r.ledgerId = null;
      if (state.settings.ledgerWarned) for (const k of Object.keys(state.settings.ledgerWarned)) if (k.startsWith(l.id + '@')) delete state.settings.ledgerWarned[k];
      save(); closeModal(); renderLedger(); toast('已删除子账本，流水保留并只扣总账');
    };
    else $('#l-cancel').onclick = closeModal;
  }

  // ---------- 内置阿里云 NLS 语音识别（录音文件识别极速版 FlashRecognizer）+ 录音按钮 ----------
  const STT_MAX_RECORD_MS = 60000;            // 单次最长录音 60 秒（到时自动停止并识别）
  const STT_MAX_BYTES = 5 * 1024 * 1024;      // 录音安全上限 5MB
  const STT_REQUEST_TIMEOUT_MS = 30000;       // 获取 token + 识别整体超时 30 秒
  const STT_TARGET_SAMPLE_RATE = 16000;       // NLS 要求 8000/16000；这里统一单声道 16k 16bit WAV
  let sttUiState = 'idle';                    // idle | requesting | recording | transcribing
  let sttSessionId = 0;
  let sttStream = null;
  let sttAudioCtx = null;
  let sttMediaSource = null;
  let sttProcessor = null;
  let sttGain = null;
  let sttPcmChunks = [];
  let sttPcmSamples = 0;
  let sttCaptureRate = 48000;
  let sttRecordStartedAt = 0;
  let sttMaxTimer = null;
  let sttTickTimer = null;
  let sttAbortCtrl = null;
  let sttReqSeq = 0;
  let sttPermissionResolve = null;
  let sttPermissionTimer = null;
  let sttTokenCache = { token: '', expireAt: 0 };

  // ---- 纯函数：阿里云 RPC 签名 / CreateToken / FlashRecognizer / WAV / 状态机 ----
  function sttPercentEncode(s) {
    return encodeURIComponent(String(s == null ? '' : s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '%20');
  }
  function sttUtf8Bytes(str) {
    const s = String(str == null ? '' : str);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else if (c < 0xD800 || c >= 0xE000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      else {
        i++;
        const c2 = s.charCodeAt(i);
        const cp = 0x10000 + ((c & 0x3FF) << 10) + (c2 & 0x3FF);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
    }
    return out;
  }
  function sttBase64Bytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] & 255);
    return btoa(bin);
  }
  function sttSha1Bytes(input) {
    const msg = Array.from(input || []).map(b => b & 255);
    const bitLen = msg.length * 8;
    msg.push(0x80);
    while ((msg.length % 64) !== 56) msg.push(0);
    const hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
    let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
    const w = new Array(80);
    for (let off = 0; off < msg.length; off += 64) {
      for (let j = 0; j < 16; j++) w[j] = ((msg[off + j * 4] << 24) | (msg[off + j * 4 + 1] << 16) | (msg[off + j * 4 + 2] << 8) | msg[off + j * 4 + 3]) >>> 0;
      for (let j = 16; j < 80; j++) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let j = 0; j < 80; j++) {
        let f, k;
        if (j < 20) { f = ((b & c) | (~b & d)) >>> 0; k = 0x5A827999; }
        else if (j < 40) { f = (b ^ c ^ d) >>> 0; k = 0x6ED9EBA1; }
        else if (j < 60) { f = ((b & c) | (b & d) | (c & d)) >>> 0; k = 0x8F1BBCDC; }
        else { f = (b ^ c ^ d) >>> 0; k = 0xCA62C1D6; }
        const temp = (rotl(a, 5) + f + e + k + w[j]) >>> 0;
        e = d; d = c; c = rotl(b, 30); b = a; a = temp;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
    }
    const out = [];
    for (const h of [h0, h1, h2, h3, h4]) out.push((h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
    return out;
  }
  function sttHmacSha1Base64(keyStr, msgStr) {
    let key = sttUtf8Bytes(keyStr);
    if (key.length > 64) key = sttSha1Bytes(key);
    while (key.length < 64) key.push(0);
    const oKey = key.map(b => b ^ 0x5c), iKey = key.map(b => b ^ 0x36);
    const inner = sttSha1Bytes(iKey.concat(sttUtf8Bytes(msgStr)));
    const outer = sttSha1Bytes(oKey.concat(inner));
    return sttBase64Bytes(outer);
  }
  function sttCanonicalQuery(params) {
    const p = params || {};
    return Object.keys(p).sort().map(k => sttPercentEncode(k) + '=' + sttPercentEncode(p[k])).join('&');
  }
  // 阿里云 POP/RPC CreateToken（HMAC-SHA1）URL；secret/URL 不写日志、不进错误消息
  function sttBuildTokenUrl(cfg, timestamp, nonce) {
    const c = cfg || {};
    const params = {
      AccessKeyId: String(c.accessKeyId || ''),
      Action: 'CreateToken',
      Format: 'JSON',
      RegionId: String(c.region || 'cn-shanghai'),
      SignatureMethod: 'HMAC-SHA1',
      SignatureNonce: String(nonce || ''),
      SignatureVersion: '1.0',
      Timestamp: String(timestamp || ''),
      Version: '2019-02-28'
    };
    const canonical = sttCanonicalQuery(params);
    const stringToSign = 'GET&%2F&' + sttPercentEncode(canonical);
    const signature = sttHmacSha1Base64(String(c.accessKeySecret || '') + '&', stringToSign);
    const base = String(c.tokenEndpoint || '');
    return base + (base.includes('?') ? '&' : '?') + 'Signature=' + sttPercentEncode(signature) + '&' + canonical;
  }
  function sttParseTokenResponse(bodyText) {
    let data;
    try { data = JSON.parse(String(bodyText == null ? '' : bodyText)); } catch (e) { return { ok: false, code: 'bad_token', message: '语音识别服务暂不可用，请稍后再试' }; }
    if (data && data.Token && typeof data.Token.Id === 'string' && data.Token.Id && Number.isFinite(Number(data.Token.ExpireTime))) {
      return { ok: true, token: data.Token.Id, expireTime: Number(data.Token.ExpireTime) };
    }
    return { ok: false, code: data && data.Code ? String(data.Code) : 'bad_token', message: '语音识别服务暂不可用，请稍后再试' };
  }
  function sttTokenStillValid(cache, nowSec) {
    return !!(cache && cache.token && Number.isFinite(Number(cache.expireAt)) && Number(cache.expireAt) > Number(nowSec) + 60);
  }
  function sttBuildRecognizerUrl(cfg, token, format, sampleRate) {
    const c = cfg || {};
    const base = String(c.recognizerEndpoint || '');
    const q = [
      'appkey=' + sttPercentEncode(c.appKey),
      'token=' + sttPercentEncode(token),
      'format=' + sttPercentEncode(format || c.format || 'wav'),
      'sample_rate=' + sttPercentEncode(sampleRate || c.sampleRate || 16000)
    ].join('&');
    return base + (base.includes('?') ? '&' : '?') + q;
  }
  function sttBuildRecognizerRequest(cfg, token, audioBytes, signal) {
    return {
      url: sttBuildRecognizerUrl(cfg, token, cfg && cfg.format, (cfg && cfg.sampleRate) || STT_TARGET_SAMPLE_RATE),
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: audioBytes,
      signal: signal || undefined
    };
  }
  function sttNlsStatusMessage(code) {
    const c = String(code == null ? '' : code);
    if (c === '20000000') return '';
    if (c === '40000003') return '录音格式异常，请重试';
    if (c === 'empty') return '没有识别到语音内容，请靠近麦克风再试一次';
    if (c === 'bad_response') return '语音识别服务暂不可用，请稍后再试';
    return '语音识别服务暂不可用，请稍后再试';
  }
  // FlashRecognizer 响应：status 20000000 成功，文本位于 flash_result.sentences[].text（不从 result 读）
  function sttParseFlashResponse(bodyText) {
    let data;
    try { data = JSON.parse(String(bodyText == null ? '' : bodyText)); } catch (e) { return { ok: false, code: 'bad_response', message: sttNlsStatusMessage('bad_response') }; }
    if (!data || typeof data !== 'object') return { ok: false, code: 'bad_response', message: sttNlsStatusMessage('bad_response') };
    if (Number(data.status) !== 20000000) {
      const code = data.status == null ? 'status_error' : String(data.status);
      return { ok: false, code, message: sttNlsStatusMessage(code) };
    }
    const sentences = data.flash_result && Array.isArray(data.flash_result.sentences) ? data.flash_result.sentences : [];
    const text = sentences.map(s => s && typeof s.text === 'string' ? s.text : '').join('').trim();
    if (!text) return { ok: false, code: 'empty', message: '没有识别到语音内容，请靠近麦克风再试一次' };
    return { ok: true, text };
  }
  function sttErrText(e) {
    if (!e) return '语音识别服务暂不可用，请稍后再试';
    if (e.sttTimeout || e.name === 'AbortError') return '语音识别超时，请检查网络后重试';
    if (e.sttMessage) return String(e.sttMessage);
    if (e.name === 'TypeError') return '网络连接失败，请检查网络后重试';
    if (e.sttCode === 'empty') return '没有识别到语音内容，请靠近麦克风再试一次';
    if (e.sttCode === '40000003') return '录音格式异常，请重试';
    return '语音识别服务暂不可用，请稍后再试';
  }
  function sttMicErrorMessage(name) {
    switch (String(name || '')) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return '未授予麦克风权限，无法录音。请在系统设置里允许「记账」使用麦克风后重试';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return '没有检测到可用的麦克风（模拟器可能未配置音频输入）';
      case 'NotReadableError':
      case 'TrackStartError':
        return '麦克风被其他应用占用或无法启动，请稍后重试';
      case 'SecurityError':
        return '当前环境不允许录音';
      case 'AbortError':
        return '录音已中断，请重试';
      default:
        return '无法访问麦克风，请检查系统权限和麦克风设备';
    }
  }
  function sttCheckLimits(durationMs, bytes, maxMs, maxBytes) {
    const limMs = Number(maxMs) > 0 ? Number(maxMs) : STT_MAX_RECORD_MS;
    const limBytes = Number(maxBytes) > 0 ? Number(maxBytes) : STT_MAX_BYTES;
    if (Number(bytes) > limBytes) return { ok: false, code: 'too_large', message: '录音文件过大，请缩短录音后重试' };
    if (Number(durationMs) > limMs) return { ok: false, code: 'too_long', message: `录音最长 ${Math.round(limMs / 1000)} 秒，请缩短录音后重试` };
    return { ok: true, code: 'ok', message: '' };
  }
  function sttCombineChunks(chunks) {
    let total = 0;
    for (const c of chunks || []) total += c && c.length ? c.length : 0;
    const out = new Float32Array(total);
    let off = 0;
    for (const c of chunks || []) { if (c && c.length) { out.set(c, off); off += c.length; } }
    return out;
  }
  function sttResampleLinear(input, srcRate, targetRate) {
    const src = input || [];
    const sr = Number(srcRate) > 0 ? Number(srcRate) : 48000;
    const tr = Number(targetRate) > 0 ? Number(targetRate) : STT_TARGET_SAMPLE_RATE;
    if (!src.length) return new Float32Array(0);
    if (sr === tr) return new Float32Array(src);
    const outLen = Math.max(1, Math.round(src.length * tr / sr));
    const out = new Float32Array(outLen);
    const ratio = sr / tr;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.min(src.length - 1, Math.floor(pos));
      const i1 = Math.min(src.length - 1, i0 + 1);
      const frac = pos - i0;
      out[i] = (Number(src[i0]) || 0) * (1 - frac) + (Number(src[i1]) || 0) * frac;
    }
    return out;
  }
  // 单声道 16bit 16k PCM WAV（FlashRecognizer format=wav&sample_rate=16000）
  function sttEncodeWav(samples, sampleRate) {
    const sr = Number(sampleRate) > 0 ? Math.round(Number(sampleRate)) : STT_TARGET_SAMPLE_RATE;
    const len = samples ? samples.length : 0;
    const dataLen = len * 2;
    const buf = new ArrayBuffer(44 + dataLen);
    const dv = new DataView(buf);
    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i)); };
    writeStr(0, 'RIFF'); dv.setUint32(4, 36 + dataLen, true); writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    writeStr(36, 'data'); dv.setUint32(40, dataLen, true);
    for (let i = 0; i < len; i++) {
      let s = Number(samples[i]) || 0;
      s = Math.max(-1, Math.min(1, s));
      dv.setInt16(44 + i * 2, Math.round(s < 0 ? s * 32768 : s * 32767), true);
    }
    return new Uint8Array(buf);
  }
  function sttBuildPcmWav(chunks, srcRate) {
    const all = sttCombineChunks(chunks);
    const resampled = sttResampleLinear(all, srcRate, STT_TARGET_SAMPLE_RATE);
    const wav = sttEncodeWav(resampled, STT_TARGET_SAMPLE_RATE);
    return { wav, samples: resampled.length };
  }
  // 状态机：idle --start--> requesting --media_ready--> recording --stop--> transcribing --result/error/cancel--> idle
  function sttTransition(cur, event) {
    switch (cur) {
      case 'idle':
        return event === 'start' ? 'requesting' : 'idle';
      case 'requesting':
        if (event === 'media_ready') return 'recording';
        if (event === 'permission_denied' || event === 'media_error' || event === 'error' || event === 'cancel' || event === 'background') return 'idle';
        return 'requesting';
      case 'recording':
        if (event === 'stop') return 'transcribing';
        if (event === 'error' || event === 'cancel' || event === 'background') return 'idle';
        return 'recording';
      case 'transcribing':
        if (event === 'result' || event === 'error' || event === 'timeout' || event === 'cancel' || event === 'background') return 'idle';
        return 'transcribing';
      default:
        return 'idle';
    }
  }
  function sttNextAction(cur) {
    if (cur === 'idle') return 'start';
    if (cur === 'recording') return 'stop';
    if (cur === 'transcribing') return 'cancel';
    return 'none';
  }

  // ---- UI 状态与录音/识别实现 ----
  function sttBtnEl() { return typeof document !== 'undefined' && document ? document.getElementById('btn-stt') : null; }
  function sttStatusEl() { return typeof document !== 'undefined' && document ? document.getElementById('stt-status') : null; }
  function sttUpdateUi() {
    const btn = sttBtnEl(), status = sttStatusEl();
    if (btn) {
      btn.classList.toggle('recording', sttUiState === 'recording');
      btn.classList.toggle('busy', sttUiState === 'transcribing');
      btn.classList.toggle('requesting', sttUiState === 'requesting');
      btn.disabled = sttUiState === 'requesting';
      const label = sttUiState === 'recording' ? '停止录音并识别' : sttUiState === 'transcribing' ? '取消识别' : sttUiState === 'requesting' ? '正在准备麦克风' : '语音输入';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
    if (status) {
      if (sttUiState === 'idle') { status.classList.remove('show'); status.textContent = ''; }
      else if (sttUiState === 'requesting') { status.textContent = '正在准备麦克风…'; status.classList.add('show'); }
      else if (sttUiState === 'recording') {
        const sec = Math.max(0, Math.floor((Date.now() - sttRecordStartedAt) / 1000));
        status.textContent = `正在录音 ${sec} 秒 · 再点麦克风停止`;
        status.classList.add('show');
      } else if (sttUiState === 'transcribing') { status.textContent = '识别中… · 点麦克风取消'; status.classList.add('show'); }
    }
  }
  function sttSetState(next) { sttUiState = next; sttUpdateUi(); }
  function sttClearTimers() {
    if (sttMaxTimer) { clearTimeout(sttMaxTimer); sttMaxTimer = null; }
    if (sttTickTimer) { clearInterval(sttTickTimer); sttTickTimer = null; }
  }
  function sttReleaseStream() {
    if (sttStream) {
      try { sttStream.getTracks().forEach(t => { try { t.stop(); } catch (e) { } }); } catch (e) { }
      sttStream = null;
    }
  }
  function sttReleaseAudio() {
    if (sttProcessor) { try { sttProcessor.onaudioprocess = null; sttProcessor.disconnect(); } catch (e) { } sttProcessor = null; }
    if (sttMediaSource) { try { sttMediaSource.disconnect(); } catch (e) { } sttMediaSource = null; }
    if (sttGain) { try { sttGain.disconnect(); } catch (e) { } sttGain = null; }
    if (sttAudioCtx) {
      const c = sttAudioCtx; sttAudioCtx = null;
      try { if (c.state !== 'closed' && typeof c.close === 'function') { const p = c.close(); if (p && p.catch) p.catch(() => { }); } } catch (e) { }
    }
    sttReleaseStream();
  }
  function sttAcceptPermission(granted) {
    if (sttPermissionTimer) { clearTimeout(sttPermissionTimer); sttPermissionTimer = null; }
    const r = sttPermissionResolve;
    sttPermissionResolve = null;
    if (r) { try { r(!!granted); } catch (e) { } }
  }
  function sttRequestPermission() {
    if (!(typeof window !== 'undefined' && window.Android && typeof window.Android.requestRecordAudioPermission === 'function')) return Promise.resolve(true);
    try { if (typeof window.Android.hasRecordAudioPermission === 'function' && window.Android.hasRecordAudioPermission()) return Promise.resolve(true); } catch (e) { }
    return new Promise(resolve => {
      sttPermissionResolve = resolve;
      if (sttPermissionTimer) clearTimeout(sttPermissionTimer);
      sttPermissionTimer = setTimeout(() => sttAcceptPermission(false), 90000);
      try { window.Android.requestRecordAudioPermission(); } catch (e) { sttAcceptPermission(false); }
    });
  }
  function sttResetIdle() {
    sttSessionId++;
    sttReqSeq++;
    if (sttAbortCtrl) { const c = sttAbortCtrl; sttAbortCtrl = null; try { c.abort(); } catch (e) { } }
    sttClearTimers();
    if (sttPermissionTimer) { clearTimeout(sttPermissionTimer); sttPermissionTimer = null; }
    const pr = sttPermissionResolve; sttPermissionResolve = null;
    if (pr) { try { pr(false); } catch (e) { } }
    sttPcmChunks = []; sttPcmSamples = 0;
    sttReleaseAudio();
    sttSetState('idle');
  }
  function resetSttForDataChange() { if (sttUiState !== 'idle') sttResetIdle(); }
  function sttOnHidden(fromVisibility) {
    if (sttUiState === 'idle') return;
    // 系统权限弹窗会使 Activity onPause；此时权限 Promise 还挂着，先等回调，随后按 document.hidden 决定是否继续
    if (sttUiState === 'requesting' && sttPermissionResolve) return;
    sttResetIdle();
  }

  async function sttFetchToken(cfg, signal) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (sttTokenStillValid(sttTokenCache, nowSec)) return sttTokenCache.token;
    const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    let nonce = '';
    try { if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') nonce = crypto.randomUUID(); } catch (e) { }
    if (!nonce) nonce = Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    const url = sttBuildTokenUrl(cfg, ts, nonce);
    let resp;
    try { resp = await fetch(url, { method: 'GET', signal: signal || undefined }); }
    catch (e) {
      const err = new Error('token network');
      err.sttPhase = 'token';
      err.name = e && e.name ? e.name : 'Error';
      throw err;
    }
    let bodyText = '';
    try { bodyText = await resp.text(); } catch (e) { bodyText = ''; }
    if (!resp.ok) {
      let code = '';
      try { const d = JSON.parse(bodyText); if (d && d.Code) code = String(d.Code); } catch (e) { }
      const err = new Error('token http ' + resp.status);
      err.httpStatus = resp.status;
      err.sttPhase = 'token';
      err.sttCode = code;
      throw err;
    }
    const parsed = sttParseTokenResponse(bodyText);
    if (!parsed.ok) {
      const err = new Error('token parse');
      err.sttPhase = 'token';
      err.sttCode = parsed.code;
      throw err;
    }
    sttTokenCache = { token: parsed.token, expireAt: parsed.expireTime };
    return parsed.token;
  }

  async function startSttRecording() {
    if (sttUiState !== 'idle') return;
    const cfg = sttBuiltinConfig();
    const check = sttBuiltinValidate(cfg);
    if (!check.ok) { toast('语音识别服务暂不可用，请稍后再试'); return; }
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || !AC || typeof AC.prototype.createScriptProcessor !== 'function') {
      toast('当前环境不支持录音，请确认系统 WebView 已更新');
      return;
    }
    const session = ++sttSessionId;
    sttSetState('requesting');
    let granted = false;
    try { granted = await sttRequestPermission(); } catch (e) { granted = false; }
    if (session !== sttSessionId || sttUiState !== 'requesting') return;
    if (!granted) { sttSetState('idle'); toast(sttMicErrorMessage('NotAllowedError')); return; }
    if (typeof document !== 'undefined' && document.hidden) { sttSetState('idle'); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      if (session !== sttSessionId || sttUiState !== 'requesting') return;
      sttSetState('idle');
      toast(sttMicErrorMessage(e && e.name));
      return;
    }
    if (session !== sttSessionId || sttUiState !== 'requesting') { try { stream.getTracks().forEach(t => t.stop()); } catch (e) { } return; }
    let ctx = null, source = null, processor = null, gain = null;
    try {
      ctx = new AC();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') { try { const rp = ctx.resume(); if (rp && rp.catch) rp.catch(() => { }); } catch (e) { } }
      source = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(4096, 1, 1);
      gain = ctx.createGain();
      gain.gain.value = 0;
      sttPcmChunks = []; sttPcmSamples = 0;
      sttCaptureRate = Number(ctx.sampleRate) || 48000;
      processor.onaudioprocess = (ev) => {
        if (sttUiState !== 'recording') return;
        const inp = ev && ev.inputBuffer ? ev.inputBuffer.getChannelData(0) : null;
        if (inp && inp.length) {
          sttPcmChunks.push(new Float32Array(inp));
          sttPcmSamples += inp.length;
        }
      };
      source.connect(processor);
      processor.connect(gain);
      gain.connect(ctx.destination);
    } catch (e) {
      try { stream.getTracks().forEach(t => t.stop()); } catch (e2) { }
      if (processor) { try { processor.disconnect(); } catch (e3) { } }
      if (source) { try { source.disconnect(); } catch (e4) { } }
      if (gain) { try { gain.disconnect(); } catch (e5) { } }
      if (ctx) { try { if (typeof ctx.close === 'function') ctx.close(); } catch (e6) { } }
      sttSetState('idle');
      toast('无法启动录音，请检查麦克风后重试');
      return;
    }
    sttStream = stream; sttAudioCtx = ctx; sttMediaSource = source; sttProcessor = processor; sttGain = gain;
    sttRecordStartedAt = Date.now();
    sttSetState('recording');
    sttClearTimers();
    sttMaxTimer = setTimeout(() => { if (sttUiState === 'recording') stopSttRecording(true); }, STT_MAX_RECORD_MS);
    sttTickTimer = setInterval(() => { if (sttUiState === 'recording') sttUpdateUi(); }, 1000);
  }
  function stopSttRecording(auto) {
    if (sttUiState !== 'recording') return;
    if (auto) toast('已到最长录音时长，自动停止并识别…');
    sttClearTimers();
    sttSetState('transcribing');
    const durationMs = Math.max(0, Date.now() - sttRecordStartedAt);
    const chunks = sttPcmChunks.slice();
    const sampleCount = sttPcmSamples;
    const rate = sttCaptureRate;
    sttPcmChunks = []; sttPcmSamples = 0;
    sttReleaseAudio();
    if (!chunks.length || !sampleCount) { sttSetState('idle'); toast('没有录到声音，请检查麦克风后重试'); return; }
    let built;
    try { built = sttBuildPcmWav(chunks, rate); } catch (e) { sttSetState('idle'); toast('录音数据异常，请重试'); return; }
    const lim = sttCheckLimits(durationMs, built.wav.length, STT_MAX_RECORD_MS + 1500, STT_MAX_BYTES);
    if (!lim.ok) { sttSetState('idle'); toast(lim.message); return; }
    transcribeStt(built.wav);
  }
  async function transcribeStt(wav) {
    const cfg = sttBuiltinConfig();
    const check = sttBuiltinValidate(cfg);
    if (!check.ok) { sttSetState('idle'); toast('语音识别服务暂不可用，请稍后再试'); return; }
    if (sttAbortCtrl) { const old = sttAbortCtrl; sttAbortCtrl = null; try { old.abort(); } catch (e) { } }
    const reqSeq = ++sttReqSeq;
    const ctrl = new AbortController();
    sttAbortCtrl = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch (e) { } }, STT_REQUEST_TIMEOUT_MS);
    sttSetState('transcribing');
    try {
      const token = await sttFetchToken(cfg, ctrl.signal);
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      const req = sttBuildRecognizerRequest(cfg, token, wav, ctrl.signal);
      const resp = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: req.signal });
      const bodyText = await resp.text();
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      if (!resp.ok) {
        const err = new Error('http ' + resp.status);
        err.httpStatus = resp.status;
        err.sttPhase = 'recognizer';
        throw err;
      }
      const parsed = sttParseFlashResponse(bodyText);
      if (!parsed.ok) {
        const err = new Error(parsed.code);
        err.sttCode = parsed.code;
        err.sttMessage = parsed.message;
        err.sttPhase = 'recognizer';
        throw err;
      }
      const input = typeof document !== 'undefined' && document ? document.getElementById('chat-input') : null;
      if (input) {
        const prev = String(input.value || '').trimEnd();
        input.value = prev ? (prev + ' ' + parsed.text) : parsed.text;
        if (typeof syncSendBtn === 'function') syncSendBtn();
      }
      sttSetState('idle');
      toast('语音已转成文字，请确认后发送');
    } catch (e) {
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      sttSetState('idle');
      if (timedOut) { const err = new Error('timeout'); err.name = 'AbortError'; toast(sttErrText(err)); }
      else toast(e && e.sttMessage ? e.sttMessage : sttErrText(e));
    } finally {
      clearTimeout(timer);
      if (sttAbortCtrl === ctrl) sttAbortCtrl = null;
    }
  }
  function onSttClick() {
    if (sttUiState === 'idle') { startSttRecording(); return; }
    if (sttUiState === 'recording') { stopSttRecording(false); return; }
    if (sttUiState === 'transcribing') { sttResetIdle(); toast('已取消识别'); return; }
  }

  // ---- 绑定按钮/事件：点开始才采集；页面隐藏/切后台/离开自动停止并释放麦克风 ----
  if (typeof window !== 'undefined') {
    window.__onSttPermission = function (granted) { sttAcceptPermission(granted); };
    const prevAppPause = window.__appPause;
    window.__appPause = function () {
      sttOnHidden(false);
      if (typeof prevAppPause === 'function') { try { return prevAppPause(); } catch (e) { } }
    };
    if (typeof window.addEventListener === 'function') window.addEventListener('pagehide', () => sttOnHidden(true));
  }
  if (typeof document !== 'undefined' && document) {
    const sttBtn = document.getElementById('btn-stt');
    if (sttBtn) {
      sttBtn.innerHTML = uiIcon('mic', 21);
      sttBtn.onclick = onSttClick;
    }
    if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (document.hidden) sttOnHidden(true); });
    sttUpdateUi();
  }

  // ---------- 统计 ----------
  // 口径开关：储蓄罐“结余转入/取出”是左手倒右手，统计时可选择排除，让消费分析只看真实收支
  const exclTransfer = () => !!state.settings.statsExcludeTransfer;
  const filterT = (rs) => exclTransfer() ? rs.filter(r => !isTransfer(r)) : rs;
  function weekRange(offset) {
    const d = new Date();
    const dow = d.getDay() === 0 ? 7 : d.getDay();
    d.setDate(d.getDate() - dow + 1 + offset * 7);
    const from = fmtDate(d);
    const e = new Date(d); e.setDate(e.getDate() + 6);
    return { from, to: fmtDate(e) };
  }
  function statsMonthCycle() { return cycleList()[ui.statsCycleIdx] || currentCycle(); }
  function statsRange() {
    const r = ui.statsRange;
    if (r === 'week') return weekRange(ui.statsWeekOffset);
    if (r === 'month') {
      const cs = statsMonthCycle();
      const n = new Date(nextResetAfter(cs) + 'T00:00:00'); n.setDate(n.getDate() - 1);
      return { from: cs, to: fmtDate(n) };
    }
    if (r === 'year') return { from: `${ui.statsYear}-01-01`, to: `${ui.statsYear}-12-31` };
    let from = $('#stats-from').value, to = $('#stats-to').value;
    if (from && to && from > to) { const t = from; from = to; to = t; }
    return { from: from || '2000-01-01', to: to || '2999-12-31' };
  }
  function rangeLabel() {
    const r = ui.statsRange;
    if (r === 'week') { const w = statsRange(); return `${w.from.slice(5).replace('-', '/')} – ${w.to.slice(5).replace('-', '/')}` + (ui.statsWeekOffset === 0 ? '（本周）' : '') + ' ▾'; }
    if (r === 'month') { const cs = statsMonthCycle(); return `${cs.slice(0, 4)}年${+cs.slice(5, 7)}月期 ▾`; }
    if (r === 'year') return `${ui.statsYear}年 ▾`;
    return '自定义起止日期';
  }
  function renderStats() {
    const { from, to } = statsRange();
    $('#stats-range-label').textContent = rangeLabel();
    $('#stats-custom').style.display = ui.statsRange === 'custom' ? '' : 'none';
    $$('#stats-seg button').forEach(b => b.classList.toggle('sel', b.dataset.r === ui.statsRange));
    $$('#stats-metric button').forEach(b => b.classList.toggle('sel', b.dataset.m === ui.statsMetric));
    const tt = $('#stats-transfer-toggle');
    if (tt) { tt.textContent = exclTransfer() ? '不含储蓄罐转账 ✓' : '含储蓄罐转账'; tt.classList.toggle('on', exclTransfer()); }
    const recs = filterT(state.records.filter(r => r.date >= from && r.date <= to));
    const exp = sum(recs, 'expense'), inc = sum(recs, 'income');
    // 月（周期）模式结余含首期期初底钱；周/年/自定义为范围内流量差额
    const monthCycle = ui.statsRange === 'month' ? statsMonthCycle() : null;
    const balance = roundMoney((monthCycle ? cycleBase(monthCycle) : 0) + inc - exp);
    $('#stats-sum').innerHTML = [['支出', money(exp)], ['收入', money(inc)], ['结余', money(balance)]]
      .map(([k, v]) => `<div class="cell"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
    const subtitle = { week: '每周小结', month: '月度小结', year: '年度小结', custom: '自定义小结' }[ui.statsRange];
    $('#stats-subtitle').textContent = subtitle;
    const metricName = { expense: '支出', income: '收入', balance: '结余' }[ui.statsMetric];
    const metricVal = ui.statsMetric === 'expense' ? exp : ui.statsMetric === 'income' ? inc : balance;
    // 与上一期对比（自定义范围不对比）
    let trend = '';
    {
      let prevVal = null, prevHas = false;
      const valOf = (rs, cs) => ui.statsMetric === 'expense' ? sum(rs, 'expense') : ui.statsMetric === 'income' ? sum(rs, 'income') : roundMoney((cs ? cycleBase(cs) : 0) + sum(rs, 'income') - sum(rs, 'expense'));
      let prevRecs = null, prevCycle = null;
      if (ui.statsRange === 'month') { prevCycle = cycleList()[ui.statsCycleIdx + 1]; if (prevCycle) prevRecs = filterT(cycleRecords(prevCycle)); }
      else if (ui.statsRange === 'week') { const w = weekRange(ui.statsWeekOffset - 1); prevRecs = filterT(state.records.filter(x => x.date >= w.from && x.date <= w.to)); }
      else if (ui.statsRange === 'year') prevRecs = filterT(state.records.filter(x => x.date >= `${ui.statsYear - 1}-01-01` && x.date <= `${ui.statsYear - 1}-12-31`));
      if (prevRecs) { prevHas = prevRecs.length > 0; prevVal = valOf(prevRecs, prevCycle); }
      if (prevVal !== null) {
        const label = { month: '比上期', week: '比上周', year: '比去年' }[ui.statsRange];
        const prevLabel = { month: '上期', week: '上周', year: '去年' }[ui.statsRange];
        if (prevVal > 0) {
          const pct = (metricVal - prevVal) / prevVal * 100;
          const word = ui.statsMetric === 'expense' ? (pct >= 0 ? '多花' : '少花') : (pct >= 0 ? '多' : '少');
          trend = ` · ${label}${word} ${Math.abs(pct).toFixed(1)}%`;
        } else if (prevVal === 0) {
          if (prevHas && metricVal !== 0) trend = ` · ${prevLabel}为 0，无法计算百分比`;
          else if (!prevHas && metricVal !== 0) trend = ` · ${prevLabel}无记录`;
        } else {
          // 上期为负时百分比会反向失真，直接给绝对变化
          const diff = roundMoney(metricVal - prevVal);
          const dir = ui.statsMetric === 'balance' ? (diff >= 0 ? '增加' : '减少') : (diff >= 0 ? '多' : '少');
          trend = ` · ${label}${dir} ${money(Math.abs(diff))} 元`;
        }
      }
    }
    $('#stats-summary').innerHTML = `${esc(rangeLabel().replace(' ▾', ''))} ${metricName}: ${money(metricVal)}<span class="trend">${trend}</span>`;
    drawBars();
    renderCalendar(from, to);
    // 环图
    const exps = recs.filter(r => r.type === 'expense');
    const byCat = {};
    for (const r of exps) byCat[r.categoryId] = (byCat[r.categoryId] || 0) + r.amount;
    const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const total = roundMoney(entries.reduce((s, e) => s + e[1], 0));
    drawRing(entries, total);
    $('#ring-legend').innerHTML = entries.length ? entries.map(([cid, v]) => {
      const c = catOf(cid);
      return `<div class="legend-row"><span class="legend-dot" style="background:${esc(c?.color || '#ccc')}"></span>${esc(catName(cid))}<span class="v">${money(v)}</span><span class="pct">${(v / total * 100).toFixed(1)}%</span></div>`;
    }).join('') : '<div class="empty-hint">该范围还没有支出记录。</div>';
    // 大额支出 Top 5
    const top5 = exps.slice().sort((a, b) => b.amount - a.amount).slice(0, 5);
    $('#top-card').style.display = top5.length ? '' : 'none';
    $('#top-list').innerHTML = top5.map(r => `<div class="mini-row" data-rid="${esc(r.id)}">${catIconSvg(r.categoryId, 32)}<div class="mr-info"><div class="mr-t">${esc(r.note) || esc(catName(r.categoryId))}</div><div class="mr-d">${esc(r.date)} · ${esc(catName(r.categoryId))}</div></div><div class="mr-amt">-${money(r.amount)}</div></div>`).join('');
    $$('#top-list .mini-row').forEach(el => el.onclick = () => openRecordModal(state.records.find(x => x.id === el.dataset.rid)));
    // 收入构成
    const incRecs = recs.filter(r => r.type === 'income');
    const byInc = {};
    for (const r of incRecs) { const k = r.incomeCat || '其他'; byInc[k] = (byInc[k] || 0) + r.amount; }
    const incEntries = Object.entries(byInc).sort((a, b) => b[1] - a[1]);
    $('#income-card').style.display = incEntries.length ? '' : 'none';
    $('#income-list').innerHTML = incEntries.map(([k, v]) => `<div class="mini-row"><div class="mr-info"><div class="mr-t">${esc(k)}</div></div><div class="mr-amt income">+${money(v)}</div><span class="mr-d" style="margin-left:8px">${(v / inc * 100).toFixed(1)}%</span></div>`).join('');
  }
  // 近 5 期柱状图（年模式为 12 个月；自定义范围超 31 天按周/多周聚合，最多约 18 根）
  function barData() {
    const r = ui.statsRange, m = ui.statsMetric;
    const val = (recs, cs) => m === 'expense' ? sum(recs, 'expense') : m === 'income' ? sum(recs, 'income') : roundMoney((cs ? cycleBase(cs) : 0) + sum(recs, 'income') - sum(recs, 'expense'));
    const out = [];
    if (r === 'year') {
      for (let mo = 1; mo <= 12; mo++) {
        const f = `${ui.statsYear}-${pad(mo)}-01`;
        const t = fmtDate(new Date(ui.statsYear, mo, 0));
        out.push({ label: pad(mo), value: val(filterT(state.records.filter(x => x.date >= f && x.date <= t)), null), current: mo === new Date().getMonth() + 1 && ui.statsYear === new Date().getFullYear() });
      }
      return out;
    }
    if (r === 'week') {
      for (let i = 4; i >= 0; i--) {
        const w = weekRange(ui.statsWeekOffset - i);
        out.push({ label: w.from.slice(5).replace('-', '/'), value: val(filterT(state.records.filter(x => x.date >= w.from && x.date <= w.to)), null), current: i === 0 && ui.statsWeekOffset === 0 });
      }
      return out;
    }
    if (r === 'month') {
      const list = cycleList();
      for (let i = 4; i >= 0; i--) {
        const cs = list[ui.statsCycleIdx + i];
        if (!cs) { out.push({ label: '', value: 0, current: false }); continue; }
        const end = cycleEnd(cs);
        out.push({ label: pad(+cs.slice(5, 7)), value: val(filterT(state.records.filter(x => x.date >= cs && x.date <= end)), cs), current: i === 0 });
      }
      return out;
    }
    // 自定义：≤31 天按天；更长按 7 天的整数倍聚合，范围越长每根覆盖越多周
    const { from, to } = statsRange();
    if (!Parser.isValidDate(from) || !Parser.isValidDate(to)) return out;
    const start = new Date(from + 'T00:00:00'), end = new Date(to + 'T00:00:00');
    if (start > end) return out;
    const totalDays = Math.round((end - start) / 86400000) + 1;
    const bucketDays = totalDays <= 31 ? 1 : 7 * Math.ceil(totalDays / (18 * 7));
    const today = todayStr();
    for (let off = 0; off < totalDays; off += bucketDays) {
      const bs = new Date(start); bs.setDate(bs.getDate() + off);
      const be = new Date(bs); be.setDate(be.getDate() + bucketDays - 1); if (be > end) be.setTime(end.getTime());
      const f = fmtDate(bs), t = fmtDate(be);
      out.push({ label: bucketDays === 1 ? pad(bs.getDate()) : `${pad(bs.getMonth() + 1)}/${pad(bs.getDate())}`, value: val(filterT(state.records.filter(x => x.date >= f && x.date <= t)), null), current: today >= f && today <= t });
    }
    return out;
  }
  function barLabel(v) {
    const a = Math.abs(v);
    if (a >= 100000) return (v / 10000).toFixed(0) + '万';
    if (a >= 10000) return (v / 10000).toFixed(1) + '万';
    return String(roundMoney(v));
  }
  function drawBars() {
    const cv = $('#chart-bars'), ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    const data = barData();
    const css = getComputedStyle(document.body);
    const primary = css.getPropertyValue('--primary-strong').trim() || '#E8C33D';
    const soft = css.getPropertyValue('--primary').trim() || '#F7D95E';
    const text = css.getPropertyValue('--text').trim() || '#222';
    const text2 = css.getPropertyValue('--text2').trim() || '#999';
    const danger = css.getPropertyValue('--danger').trim() || '#E86A6A';
    const line = css.getPropertyValue('--line').trim() || '#eee';
    const W = cv.width, H = cv.height, padB = 54, padT = 22, plotH = H - padT - padB;
    const vals = data.map(d => Number(d.value) || 0);
    const maxPos = Math.max(0, ...vals), maxNeg = Math.max(0, ...vals.map(v => -v));
    const both = maxPos > 0 && maxNeg > 0;
    const posH = both ? plotH * maxPos / (maxPos + maxNeg) : (maxPos > 0 ? plotH : 0);
    const negH = plotH - posH;
    const zeroY = padT + posH;
    const n = data.length || 1, slot = W / n, bw = Math.min(26, slot * 0.36);
    data.forEach((d, i) => {
      if (!d.current) return;
      ctx.fillStyle = soft; ctx.globalAlpha = .55;
      roundRect(ctx, slot * i + slot * .1, padT - 6, slot * .8, plotH + 12, 18); ctx.fill();
      ctx.globalAlpha = 1;
    });
    if (maxNeg > 0) {
      ctx.strokeStyle = line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, zeroY); ctx.lineTo(W, zeroY); ctx.stroke();
    }
    const longLabel = data.some(d => String(d.label).length > 2);
    ctx.textAlign = 'center';
    data.forEach((d, i) => {
      const v = vals[i], x = slot * i + slot / 2;
      if (v !== 0) {
        const positive = v > 0;
        const h = positive ? (maxPos > 0 ? v / maxPos * posH : 0) : (maxNeg > 0 ? (-v) / maxNeg * negH : 0);
        if (h > 0) {
          ctx.fillStyle = positive ? primary : danger;
          const y = positive ? zeroY - h : zeroY;
          roundRect(ctx, x - bw / 2, y, bw, h, Math.min(bw / 2, h)); ctx.fill();
          ctx.font = '14px sans-serif';
          ctx.fillStyle = positive ? text : danger;
          ctx.textBaseline = positive ? 'bottom' : 'top';
          ctx.fillText(barLabel(v), x, positive ? Math.max(14, zeroY - h - 3) : Math.min(H - padB + 18, zeroY + h + 3));
        }
      }
      ctx.fillStyle = d.current ? text : text2;
      ctx.font = (d.current ? 'bold ' : '') + (longLabel ? '15px' : '20px') + ' sans-serif';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(d.label, x, H - 14);
    });
    ctx.textBaseline = 'alphabetic';
  }
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  // 日历格子（仅月模式显示）
  function renderCalendar(from, to) {
    const box = $('#stats-calendar');
    if (ui.statsRange !== 'month') { box.innerHTML = ''; return; }
    const days = [];
    let d = new Date(from + 'T00:00:00'); const e = new Date(to + 'T00:00:00');
    while (d <= e) { days.push(fmtDate(d)); d.setDate(d.getDate() + 1); }
    const byDay = {};
    for (const r of filterT(state.records)) if (r.type === 'expense' && r.date >= from && r.date <= to) byDay[r.date] = (byDay[r.date] || 0) + r.amount;
    const first = new Date(days[0] + 'T00:00:00');
    const lead = (first.getDay() + 6) % 7;
    let html = '<div class="cal-head">' + ['一', '二', '三', '四', '五', '六', '日'].map(w => `<span>${w}</span>`).join('') + '</div><div class="cal-grid">';
    for (let i = 0; i < lead; i++) html += '<div class="cal-cell blank"></div>';
    for (const day of days) {
      const has = byDay[day] > 0;
      const isToday = day === todayStr();
      html += `<div class="cal-cell ${has ? 'has' : ''} ${isToday ? 'today' : ''}" data-day="${day}"><div class="d">${isToday ? '今' : +day.slice(8)}</div>${has ? `<div class="a">-${money(byDay[day])}</div>` : ''}</div>`;
    }
    box.innerHTML = html + '</div>';
    $$('#stats-calendar .cal-cell[data-day]').forEach(c => c.onclick = () => { ui.cycleStart = statsMonthCycle(); ui.flowSearch = c.dataset.day; show('ledger'); $('#flow-search').value = c.dataset.day; });
  }
  function drawRing(entries, total) {
    const cv = $('#chart-ring'), ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (!entries.length) { ctx.fillStyle = '#999'; ctx.font = '24px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('暂无数据', 300, 190); return; }
    const cx = 300, cy = 180, R = 130, r = 78;
    let a = -Math.PI / 2;
    for (const [cid, v] of entries) {
      const ang = v / total * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, R, a, a + ang);
      ctx.arc(cx, cy, r, a + ang, a, true);
      ctx.closePath();
      ctx.fillStyle = catOf(cid).color;
      ctx.fill();
      a += ang;
    }
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--text');
    ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(money(total), cx, cy + 2);
    ctx.font = '20px sans-serif'; ctx.fillStyle = '#999';
    ctx.fillText('总支出', cx, cy + 34);
  }

  // ---------- 设置 ----------
  let aiModelOptions = [];
  // 点模型下拉外面才收起，保证下拉里可以上下滑动而不被打断
  document.addEventListener('pointerdown', (e) => {
    const dd = document.getElementById('s-ai-model-dropdown');
    if (!dd || !dd.classList.contains('show')) return;
    const picker = dd.closest('.model-picker');
    if (picker && picker.contains(e.target)) return;
    dd.classList.remove('show');
  }, true);
  function renderBudget() {
    const s = state.settings;
    $('#budget-scroll').innerHTML = `
      <div class="set-group"><h3>周期</h3>
        <div class="set-row"><span>每期期初余额（元）<div class="desc">每期开始时的底钱，计入结余；默认为 0</div></span>
          <input type="number" id="s-init-bal" inputmode="decimal" min="0" step="1" placeholder="0" value="${s.initialBalance || ''}"></div>
        <div class="set-row"><span>每月重置日<div class="desc">一期从重置日到下月重置日前一天</div></span>
          <select id="s-reset">${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}" ${s.resetDay === i + 1 ? 'selected' : ''}>${i + 1} 号</option>`).join('')}</select></div>
        <div class="set-row"><span>手动开始新一期<div class="desc">发工资日不固定时用，从今天起算</div></span><button class="mini-btn" id="s-newcycle">开始</button></div>
        <div class="set-row"><span>进度条显示<div class="desc">今日可用下方的进度条，显示已用还是剩余</div></span>
          <select id="s-progress-mode"><option value="used" ${s.progressMode !== 'remain' ? 'selected' : ''}>已用多少</option><option value="remain" ${s.progressMode === 'remain' ? 'selected' : ''}>还剩多少</option></select></div>
      </div>
      <div class="set-group" id="set-ledgers"><h3>子账本</h3>
        ${state.ledgers.map(l => `<div class="set-row"><span>${esc(catName(l.categoryId))}<div class="desc">每期额度 ${money(l.budget || 0)} 元</div></span><button class="mini-btn" data-edit-ledger="${esc(l.id)}">编辑</button></div>`).join('') || '<div class="set-row"><span class="val">还没添加</span></div>'}
        <div class="set-row"><span>添加子账本</span><button class="mini-btn" id="s-add-ledger">+ 添加</button></div>
      </div>
      <div class="set-group" id="set-cats"><h3>分类</h3>
        <div class="set-row"><span>分类管理<div class="desc">自定义大类、语料库、图标与颜色</div></span><button class="mini-btn" id="b-cats">管理</button></div>
      </div>
      <div style="text-align:center;color:var(--text2);font-size:12px;padding:10px 0 20px">额度只是使用上限，不影响总账结余</div>`;
    $('#s-reset').onchange = (e) => {
      const v = +e.target.value;
      if (confirm(`重置日改为 ${v} 号？\n周期会按新规则重新划分，历史流水不会丢失，储蓄罐会按新周期重新对账。`)) { s.resetDay = v; s.cycleAnchor = null; ui.cycleStart = null; save(); settlePiggy(); toast('已修改重置日，储蓄罐已重新对账'); }
      else e.target.value = s.resetDay;
    };
    $('#s-newcycle').onclick = () => {
      if (confirm('从今天起开始新一期？本期统计会重新计算，历史流水保留，储蓄罐会重新对账。')) { s.cycleAnchor = todayStr(); ui.cycleStart = null; save(); settlePiggy(); toast('已开始新一期，储蓄罐已重新对账'); }
    };
    $('#s-add-ledger').onclick = () => openLedgerModal();
    $('#b-cats').onclick = () => show('cats');
    $$('[data-edit-ledger]').forEach(b => b.onclick = () => openLedgerModal(null, b.dataset.editLedger));
    $('#s-init-bal').onchange = (e) => { const raw = parseFloat(e.target.value); s.initialBalance = Number.isFinite(raw) ? roundMoney(Math.max(0, raw)) : 0; e.target.value = s.initialBalance || ''; save(); settlePiggy(); toast('已保存期初余额'); };
    $('#s-progress-mode').onchange = (e) => { s.progressMode = e.target.value; save(); toast('已切换，回账本页查看'); };
  }

  function renderSettings() {
    const s = state.settings;
    $('#settings-scroll').innerHTML = `
      <div class="set-group"><h3>外观</h3>
        <div class="set-row"><span>深浅色</span><select id="s-mode">
          <option value="system" ${s.mode === 'system' ? 'selected' : ''}>跟随系统</option>
          <option value="light" ${s.mode === 'light' ? 'selected' : ''}>浅色</option>
          <option value="dark" ${s.mode === 'dark' ? 'selected' : ''}>深色</option>
          <option value="scheduled" ${s.mode === 'scheduled' ? 'selected' : ''}>定时深色</option></select></div>
        <div id="s-dark-schedule" style="display:${s.mode === 'scheduled' ? 'block' : 'none'}">
          <div class="set-row"><span>深色开始时间<div class="desc">每天此时自动切换为深色</div></span><input type="time" id="s-dark-start" value="${s.darkStart || '22:00'}"></div>
          <div class="set-row"><span>深色结束时间<div class="desc">支持跨午夜，如 22:00–07:00；起止相同为全天深色</div></span><input type="time" id="s-dark-end" value="${s.darkEnd || '07:00'}"></div>
        </div>
        <div class="theme-grid">${THEMES.map(t => `<button class="theme-option ${s.theme === t.id ? 'sel' : ''}" data-theme-id="${t.id}"><div class="theme-swatch" style="background:${t.color}"></div>${t.name}</button>`).join('')}</div>
      </div>
      <div class="set-group"><h3>触感</h3>
        <div class="set-row"><span>翻页灵敏度<div class="desc">越高页面跟手越快，短滑也更容易翻页；慢拖位置由吸附阈值决定</div></span><span style="display:flex;align-items:center;gap:4px"><input id="s-swipe-val" class="swipe-num" type="number" min="10" max="100" step="1" value="${Math.round((220 - (s.swipeThreshold || 80)) / 2)}">%</span></div>
        <div class="set-row"><input type="range" id="s-swipe" min="10" max="100" step="1" value="${Math.round((220 - (s.swipeThreshold || 80)) / 2)}" style="flex:1;accent-color:var(--primary)"></div>
        <div class="swipe-ticks">${'<i></i>'.repeat(10)}</div>
        <div class="set-row"><span>翻页吸附阈值<div class="desc">跟手拖过屏宽的这个比例，松手即翻页；默认 22%</div></span><span style="display:flex;align-items:center;gap:4px"><input id="s-snap-val" class="swipe-num" type="number" min="10" max="100" step="1" value="${s.snapPercent || 22}">%</span></div>
        <div class="set-row"><input type="range" id="s-snap" min="10" max="100" step="1" value="${s.snapPercent || 22}" style="flex:1;accent-color:var(--primary)"></div>
        <div class="swipe-ticks">${'<i></i>'.repeat(10)}</div>
        <div class="set-row"><span>震动强度<div class="desc">0% 关闭；100% 为最大振幅，以上通过延长时间增强体感</div></span><span style="display:flex;align-items:center;gap:4px"><input id="s-vib-val" class="swipe-num" type="number" min="0" max="200" step="1" value="${s.vibrationStrength ?? 100}">%</span></div>
        <div class="set-row"><input type="range" id="s-vib" min="0" max="200" step="1" value="${s.vibrationStrength ?? 100}" style="flex:1;accent-color:var(--primary)"></div>
        <div class="swipe-ticks">${'<i></i>'.repeat(21)}</div>
        <div class="set-row"><span>翻页震动<div class="desc">滑动翻页或点顶部导航时轻震一下</div></span><button class="mini-btn" id="s-vib-test">测试震动</button></div>
      </div>
      <div class="set-group ai-group"><h3>AI 接入（可选，默认关闭）</h3>
        <div class="set-row"><span>平台<div class="desc">选择后自动填地址和模型，只需粘 Key</div></span>
          <select id="s-ai-preset"><option value="">自定义</option><option value="deepseek">DeepSeek</option><option value="qwen">通义千问</option><option value="kimi">Kimi</option><option value="glm">智谱 GLM</option></select></div>
        <div class="set-row"><span>启用 AI 助手<div class="desc">偏向账单与消费分析，也可回答其他问题；启用后才会联网</div></span>
          <select id="s-ai-on"><option value="0" ${!s.ai.enabled ? 'selected' : ''}>关闭</option><option value="1" ${s.ai.enabled ? 'selected' : ''}>开启</option></select></div>
        <div class="set-row"><span>接口地址</span><input type="text" id="s-ai-url" placeholder="https://api.deepseek.com" value="${esc(s.ai.baseUrl)}"></div>
        <div class="set-row"><span>API Key</span><input type="password" id="s-ai-key" placeholder="sk-..." value="${esc(s.ai.apiKey)}"></div>
        <div class="set-row model-row"><span>模型<div class="desc">输入关键字搜索，点击结果选定；也可以直接填写模型名</div></span><div class="model-picker"><div class="model-input-line"><input type="text" id="s-ai-model" placeholder="输入或搜索模型，如 deepseek-chat" value="${esc(s.ai.model)}" autocomplete="off"><button class="mini-btn" id="s-ai-load-models">获取模型</button></div><div id="s-ai-model-dropdown" class="model-dropdown"></div></div></div>
        <div class="set-row"><span class="desc">兼容 OpenAI /v1/chat/completions；Key 只存本机，AI 总结时会发送账目摘要与近期流水</span><button class="mini-btn" id="s-ai-test">测试连接</button></div>
      </div>
      <div class="set-group"><h3>数据</h3>
        <div class="set-row"><span>导出备份（JSON，含全部设置，不含 AI / 语音服务密钥）</span><button class="mini-btn" id="s-export">导出</button></div>
        <div class="set-row"><span>导入备份</span><button class="mini-btn" id="s-import">导入</button></div>
        <div class="set-row"><span>导出流水 CSV</span><button class="mini-btn" id="s-csv">导出</button></div>
        <div class="set-row"><span class="danger-text">清空全部数据</span><button class="mini-btn danger-text" id="s-clear">清空</button></div>
      </div>
      <div style="text-align:center;color:var(--text2);font-size:12px;padding:10px 0 20px">数据只保存在本机 · 离线可用 · ${window.APP_VERSION || ''}</div>`;
    $('#s-mode').onchange = (e) => {
      s.mode = e.target.value; save(); applyTheme();
      $('#s-dark-schedule').style.display = s.mode === 'scheduled' ? 'block' : 'none';
    };
    $('#s-dark-start').onchange = (e) => { s.darkStart = e.target.value || '22:00'; save(); applyTheme(); };
    $('#s-dark-end').onchange = (e) => { s.darkEnd = e.target.value || '07:00'; save(); applyTheme(); };
    $$('.theme-option').forEach(b => b.onclick = () => { s.theme = b.dataset.themeId; save(); applyTheme(); renderSettings(); });
    const AI_PRESETS = {
      deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
      qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode', model: 'qwen-plus' },
      kimi: { baseUrl: 'https://api.moonshot.cn', model: 'moonshot-v1-8k' },
      glm: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' }
    };
    $('#s-ai-preset').onchange = (e) => {
      const p = AI_PRESETS[e.target.value];
      if (!p) return;
      s.ai.baseUrl = p.baseUrl; s.ai.model = p.model; save();
      $('#s-ai-url').value = p.baseUrl; $('#s-ai-model').value = p.model;
      toast('已填好地址和模型，粘贴 API Key 即可');
    };
    // 灵敏度百分比 ↔ 滑动距离阈值：100% = 20px 轻滑即翻，10% = 200px
    const p2t = p => 220 - 2 * p;
    $('#s-swipe').oninput = (e) => { const p = +e.target.value; s.swipeThreshold = p2t(p); $('#s-swipe-val').value = p; save(); };
    $('#s-swipe-val').onchange = (e) => {
      let p = Math.round(+e.target.value || 70);
      p = Math.min(100, Math.max(10, p));
      e.target.value = p; $('#s-swipe').value = p;
      s.swipeThreshold = p2t(p); save();
    };
    const setSnapPercent = p => {
      p = Number(p); if (!Number.isFinite(p)) p = 22;
      p = Math.min(100, Math.max(10, Math.round(p)));
      s.snapPercent = p;
      $('#s-snap').value = p; $('#s-snap-val').value = p; save();
    };
    $('#s-snap').oninput = (e) => setSnapPercent(e.target.value);
    $('#s-snap-val').onchange = (e) => setSnapPercent(e.target.value);
    // 震动强度：0% 关闭；1%–100% 调振幅；101%–200% 保持最大振幅并延长震动
    const setVibStrength = p => {
      p = Number(p); if (!Number.isFinite(p)) p = 100;
      p = Math.min(200, Math.max(0, Math.round(p)));
      s.vibrationStrength = p;
      $('#s-vib').value = p; $('#s-vib-val').value = p; save();
    };
    $('#s-vib').oninput = (e) => setVibStrength(e.target.value);
    $('#s-vib-val').onchange = (e) => { setVibStrength(e.target.value); haptic(100); };
    $('#s-vib').onchange = () => haptic(100);
    $('#s-vib-test').onclick = () => {
      const info = [];
      info.push('版本: ' + (window.APP_VERSION || '未知'));
      info.push('原生桥接: ' + (window.Android ? '已注入' : '不存在'));
      info.push('强度设置: ' + (s.vibrationStrength ?? 100) + '%');
      try { info.push('振动马达: ' + (window.Android && Android.vibrateInfo ? Android.vibrateInfo() : '接口未知')); }
      catch (e) { info.push('振动马达: 查询异常'); }
      const vp = vibrationParams(600);
      try {
        if (vp.percent <= 0) info.push('原生振动: 当前为 0%，未执行');
        else if (window.Android && Android.vibrate) {
          const result = Android.vibrate(vp.ms, vp.amplitude);
          info.push('原生振动: ' + (result || '无返回值'));
        } else info.push('原生振动: 无接口');
      }
      catch (e) { info.push('原生振动: 调用异常 ' + e.message); }
      if (vp.percent > 0 && !(window.Android && Android.vibrate)) {
        try {
          if (navigator.vibrate) { const r = navigator.vibrate(vp.ms); info.push('浏览器振动: ' + (r ? '已接受' : '被拒绝')); }
          else info.push('浏览器振动: 不支持');
        } catch (e) { info.push('浏览器振动: 异常'); }
      }
      alert(info.join('\n'));
    };
    $('#s-ai-on').onchange = (e) => { s.ai.enabled = e.target.value === '1'; save(); };
    $('#s-ai-url').onchange = (e) => { s.ai.baseUrl = e.target.value.trim().replace(/\/+$/, ''); save(); };
    $('#s-ai-key').onchange = (e) => { s.ai.apiKey = e.target.value.trim(); save(); };
    const modelInput = $('#s-ai-model'), modelDropdown = $('#s-ai-model-dropdown');
    // 拖动/滑动下拉时不触发选择：移动超过 8px 就标记为滑动，随后的 click 忽略
    let pointerStart = null, pointerMoved = false;
    modelDropdown.addEventListener('pointerdown', (e) => {
      pointerStart = { x: e.clientX, y: e.clientY }; pointerMoved = false;
    }, { passive: true });
    modelDropdown.addEventListener('pointermove', (e) => {
      if (pointerStart && Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y) > 8) pointerMoved = true;
    }, { passive: true });
    modelDropdown.addEventListener('pointercancel', () => { pointerMoved = true; }, { passive: true });
    // 模型列表可能几千条：数据保持完整，DOM 只挂载可视窗口附近约 80 条，固定行高 46px
    const MODEL_ROW_H = 46, MODEL_WINDOW = 80;
    let modelMatches = [], modelTopSpacer = null, modelWin = null, modelBottomSpacer = null, modelWindowStart = -1;
    function renderModelWindow(force) {
      if (!modelWin) return;
      const total = modelMatches.length;
      const start = Math.min(Math.max(0, Math.floor(modelDropdown.scrollTop / MODEL_ROW_H) - 8), Math.max(0, total - MODEL_WINDOW));
      if (!force && start === modelWindowStart) return;
      modelWindowStart = start;
      const end = Math.min(total, start + MODEL_WINDOW);
      modelTopSpacer.style.height = (start * MODEL_ROW_H) + 'px';
      modelBottomSpacer.style.height = ((total - end) * MODEL_ROW_H) + 'px';
      modelWin.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (let i = start; i < end; i++) {
        const name = modelMatches[i];
        const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.title = name;
        b.onclick = () => {
          if (pointerMoved) { pointerMoved = false; return; }
          modelInput.value = name; s.ai.model = name; save();
          modelDropdown.classList.remove('show'); toast('已选择模型：' + name);
        };
        frag.appendChild(b);
      }
      modelWin.appendChild(frag);
    }
    function drawModelOptions(showAll) {
      const q = showAll ? '' : modelInput.value.trim().toLowerCase();
      modelMatches = aiModelOptions.filter(m => String(m).toLowerCase().includes(q));
      modelDropdown.innerHTML = '';
      modelTopSpacer = modelWin = modelBottomSpacer = null; modelWindowStart = -1;
      if (modelMatches.length) {
        modelTopSpacer = document.createElement('div'); modelWin = document.createElement('div'); modelBottomSpacer = document.createElement('div');
        modelDropdown.appendChild(modelTopSpacer); modelDropdown.appendChild(modelWin); modelDropdown.appendChild(modelBottomSpacer);
      } else {
        const empty = document.createElement('div'); empty.className = 'model-empty';
        empty.textContent = aiModelOptions.length ? '没有匹配的模型，继续输入可直接使用自定义模型名' : '先点“获取模型”，或直接在输入框填写模型名';
        modelDropdown.appendChild(empty);
      }
      modelDropdown.classList.add('show');
      modelDropdown.scrollTop = 0;
      renderModelWindow(true);
    }
    modelDropdown.onscroll = () => renderModelWindow(false);
    modelInput.onfocus = drawModelOptions;
    modelInput.onclick = () => drawModelOptions();
    modelInput.oninput = () => { s.ai.model = modelInput.value.trim(); save(); drawModelOptions(); };
    $('#s-ai-load-models').onclick = async () => {
      // 以输入框当前值为准，避免修改地址后还没失焦就获取旧配置
      s.ai.baseUrl = $('#s-ai-url').value.trim().replace(/\/+$/, '');
      s.ai.apiKey = $('#s-ai-key').value.trim();
      s.ai.model = modelInput.value.trim(); save();
      const btn = $('#s-ai-load-models'); btn.disabled = true; btn.textContent = '获取中…';
      try {
        const models = await fetchAiModels();
        if (!models.length) { toast('平台没有返回模型列表，可继续手动填写'); return; }
        aiModelOptions = models; modelInput.focus(); modelInput.select(); drawModelOptions(true);
        toast(`已获取 ${models.length} 个模型，输入关键字即可搜索`);
      } catch (e) { toast('获取模型失败：' + aiErrText(e)); }
      finally { btn.disabled = false; btn.textContent = '获取模型'; }
    };
    $('#s-ai-test').onclick = testAi;
    $('#s-export').onclick = exportJson;
    $('#s-import').onclick = importJson;
    $('#s-csv').onclick = exportCsv;
    $('#s-clear').onclick = () => {
      if (confirm('确定清空全部数据？流水、子账本、聊天记录都会删除，且无法恢复。建议先导出备份。')) {
        if (confirm('再确认一次：真的要清空吗？')) {
          (async () => {
            await clearImageStore();
            state = defaultState(); normalizeState(); resetUiForDataChange(); save();
            applyTheme(); renderChat(); renderSettings(); renderPendingImages(); syncSendBtn();
            toast('已清空');
          })();
        }
      }
    };
  }

  // ---------- 分类管理：大类、语料库、图标 ----------
  function renderCats() {
    const used = {};
    for (const r of state.records) if (r.type === 'expense') used[r.categoryId] = (used[r.categoryId] || 0) + 1;
    $('#cats-scroll').innerHTML = `
      <div class="cat-top">
        <button class="mini-btn" id="cm-new">+ 新建大类</button>
        <button class="mini-btn ghost" id="cm-presets">候选大类</button>
      </div>
      <div class="set-group"><h3>全部大类（${CATEGORIES.length}）</h3>
        ${CATEGORIES.map(c => {
          const desc = c.system ? '系统兜底：删除大类后的流水归到这里' : `内置 ${catBuiltinWords(c.id).length} 词 · 自加 ${catWords(c.id).length} · 流水 ${used[c.id] || 0}`;
          return `<div class="cat-row">${catIconSvg(c, 40)}
            <div class="cr-info"><div class="cr-name">${esc(c.name)}</div><div class="cr-desc">${desc}</div></div>
            <div class="cr-btns">${c.system ? '' : `<button class="mini-btn" data-words="${esc(c.id)}">语料</button>${c.custom ? `<button class="mini-btn" data-edit="${esc(c.id)}">编辑</button>` : ''}`}</div></div>`;
        }).join('')}
      </div>
      <div style="text-align:center;color:var(--text2);font-size:12px;padding:10px 0 20px">候选大类自带内置语料 · 自加的词优先于内置词库 · 内置大类不能删除</div>`;
    $('#cm-new').onclick = () => openCatEditModal(null);
    $('#cm-presets').onclick = openPresetModal;
    $$('#cats-scroll [data-words]').forEach(b => b.onclick = () => openCatWordsModal(b.dataset.words));
    $$('#cats-scroll [data-edit]').forEach(b => b.onclick = () => openCatEditModal(b.dataset.edit));
  }

  // 语料库弹层：上面是大类自带的内置语料（只读、已生效），下面是用户补充的说法
  function openCatWordsModal(catId) {
    const c = catOf(catId);
    const builtinList = [...new Set(catBuiltinWords(catId))];
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>「${esc(c.name)}」语料库</h2>
      <div class="cm-note">内置语料 <b>${builtinList.length}</b> 个词，添加大类后已经自动生效；下面只需要补充你习惯的不同说法。</div>
      <details class="cm-builtin" id="cw-builtin"><summary>内置语料 ${builtinList.length} 词（已生效，无需添加）</summary>
        <div class="kw-box">${builtinList.map(w => `<span class="kw-tag builtin">${esc(w)}</span>`).join('') || '<span class="cm-empty">没有内置语料</span>'}</div>
      </details>
      <div class="cm-sub"><span>自加语料 <b id="cw-count">0</b> 词</span></div>
      <div class="kw-box" id="cw-list"></div>
      <div class="form-row cm-add"><input id="cw-input" type="text" placeholder="输入词，空格或逗号隔开可加多个" autocomplete="off"><button class="mini-btn" id="cw-add">添加</button></div>
      <div class="modal-btns"><button class="btn-primary" id="cw-done">完成</button></div>
    </div></div>`);
    const draw = () => {
      const list = catWords(catId);
      $('#cw-list').innerHTML = list.length ? list.map(w => `<span class="kw-tag">${esc(w)}<b data-del="${esc(w)}">×</b></span>`).join('') : '<span class="cm-empty">还没有自加词，在下面输入添加</span>';
      $('#cw-count').textContent = list.length;
    };
    const add = raw => {
      if (!addCatWords(catId, raw)) toast('没有可添加的词（重复、内置已有、超过 12 个字或只有数字）');
      $('#cw-input').value = ''; draw();
    };
    $('#cw-add').onclick = () => add($('#cw-input').value);
    $('#cw-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add($('#cw-input').value); } });
    $('#cw-list').onclick = e => { const w = e.target.dataset && e.target.dataset.del; if (w) { removeCatWord(catId, w); draw(); } };
    $('#cw-done').onclick = () => { closeModal(); renderCats(); };
    draw();
  }

  // 候选大类库：点一下添加，添加后直接打开语料库
  function openPresetModal() {
    const names = new Set(CATEGORIES.map(c => c.name));
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>候选大类</h2>
      <div class="cm-note">点一下添加；每个候选自带内置语料，添加后立即生效，之后可以补充自己的说法。</div>
      <div class="preset-grid" id="cm-preset-grid">
        ${PRESET_CATEGORIES.map(p => {
          const done = names.has(p.name);
          return `<button class="preset-item${done ? ' done' : ''}" data-key="${p.key}" ${done ? 'disabled' : ''}>${iconImg(p.icon, 48)}<span>${p.name}</span><em>${done ? '已添加' : `添加 · ${p.words.length} 词`}</em></button>`;
        }).join('')}
      </div>
      <div class="modal-btns"><button class="btn-ghost" id="cm-preset-close">关闭</button></div>
    </div></div>`);
    $$('#cm-preset-grid .preset-item').forEach(b => b.onclick = () => addPresetCat(b.dataset.key));
    $('#cm-preset-close').onclick = closeModal;
  }
  function addPresetCat(key) {
    const p = PRESET_CATEGORIES.find(x => x.key === key);
    if (!p) return;
    if (CATEGORIES.some(c => c.name === p.name)) { toast(`「${p.name}」已经添加过了`); return; }
    const cat = { id: uid(), name: p.name, icon: p.icon, color: p.color, preset: p.key };
    state.customCats.push(cat);
    rebuildCategories(state.customCats); save();
    renderCats();
    toast(`已添加「${p.name}」`);
    openCatWordsModal(cat.id);
  }

  // 新建 / 编辑自建大类：名称、图标、颜色
  function openCatEditModal(catId) {
    const c = catId ? CATEGORY_MAP[catId] : null;
    const isEdit = !!(c && c.custom);
    let icon = c ? c.icon : 'text';
    let color = c ? c.color : CAT_COLORS[Math.floor(Math.random() * CAT_COLORS.length)];
    const iconIds = ['text'].concat(Object.keys(ICONS).filter(k => !['income', 'wallet', 'more', 'piggy'].includes(k)), CAT_ICON_IMAGES.filter(k => k !== 'dots'));
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>${isEdit ? '编辑大类' : '新建大类'}</h2>
      <div class="form-row"><label>名称（建议两个字，不能和已有大类重名）</label><input id="ce-name" type="text" maxlength="6" placeholder="如：宠物" value="${esc(c ? c.name : '')}"></div>
      <div class="form-row"><label>图标</label><div class="icon-pick" id="ce-icons">
        ${iconIds.map(id => id === 'text' ? '<button data-icon="text" title="用名称首字"></button>' : `<button data-icon="${id}">${ICONS[id] ? iconSvg(id, 34) : iconImg(id, 34)}</button>`).join('')}
      </div></div>
      <div class="form-row"><label>颜色（统计页环形图用）</label><div class="color-pick" id="ce-colors">
        ${CAT_COLORS.map(x => `<button data-color="${x}" style="background:${x}" aria-label="${x}"></button>`).join('')}
      </div></div>
      <div class="modal-btns">
        ${isEdit ? '<button class="btn-danger" id="ce-del">删除</button>' : '<button class="btn-ghost" id="ce-cancel">取消</button>'}
        <button class="btn-primary" id="ce-save">保存</button></div>
    </div></div>`);
    const sync = () => {
      $$('#ce-icons button').forEach(b => b.classList.toggle('sel', b.dataset.icon === icon));
      $$('#ce-colors button').forEach(b => b.classList.toggle('sel', b.dataset.color === color));
      $('#ce-icons button[data-icon="text"]').innerHTML = iconText([...($('#ce-name').value.trim() || '字')][0], color, 34);
    };
    $$('#ce-icons button').forEach(b => b.onclick = () => { icon = b.dataset.icon; sync(); });
    $$('#ce-colors button').forEach(b => b.onclick = () => { color = b.dataset.color; sync(); });
    $('#ce-name').oninput = sync;
    sync();
    $('#ce-save').onclick = () => {
      const name = $('#ce-name').value.trim();
      if (!name) { toast('先填名称'); return; }
      if ([...name].length > 6) { toast('名称最多 6 个字'); return; }
      if (/[<>&"']/.test(name)) { toast('名称不能包含 < > & 或引号'); return; }
      if (CATEGORIES.some(x => x.name === name && x.id !== catId)) { toast(`已经有「${name}」这个大类了`); return; }
      if (isEdit) Object.assign(state.customCats.find(x => x.id === catId), { name, icon, color });
      else state.customCats.push({ id: uid(), name, icon, color, preset: null });
      rebuildCategories(state.customCats); save(); closeModal(); renderCats(); toast('已保存');
    };
    if (isEdit) $('#ce-del').onclick = () => openCatDeleteModal(catId);
    else $('#ce-cancel').onclick = closeModal;
  }

  // 删除确认弹层：流水不删，整体归到「未分类」
  function openCatDeleteModal(catId) {
    const c = catOf(catId);
    const n = state.records.filter(r => r.type === 'expense' && r.categoryId === catId).length;
    const words = catWords(catId).length;
    const ledger = ledgerOf(catId);
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>删除「${esc(c.name)}」？</h2>
      <div class="cm-note">
        该分类下的 <b>${n}</b> 条流水会归到「未分类」，不会被删除。<br>
        语料库里的 <b>${words}</b> 个词${ledger ? `和它的子账本（额度 ${money(ledger.budget || 0)} 元）` : ''}会一起删除。
      </div>
      <div class="modal-btns"><button class="btn-ghost" id="cd-cancel">取消</button><button class="btn-danger" id="cd-ok">确认删除</button></div>
    </div></div>`);
    $('#cd-cancel').onclick = () => openCatEditModal(catId);
    $('#cd-ok').onclick = () => {
      for (const r of state.records) if (r.categoryId === catId) { r.categoryId = UNCATEGORIZED.id; r.ledgerId = null; }
      state.ledgers = state.ledgers.filter(l => l.categoryId !== catId);
      delete state.catKeywords[catId];
      delete state.learned[catId];
      state.customCats = state.customCats.filter(x => x.id !== catId);
      rebuildCategories(state.customCats); save(); closeModal(); renderCats();
      toast(`已删除「${c.name}」，${n} 条流水归到未分类`);
    };
  }

  // ---------- 备份 ----------
  // bom：仅 CSV 需要（Excel 识别中文）；JSON 不能带 BOM，否则导入解析失败
  function downloadFile(name, content, mime, bom) {
    const data = (bom ? '\ufeff' : '') + content;
    if (window.Android && Android.saveFile) {
      const b64 = btoa(unescape(encodeURIComponent(data)));
      try { toast(Android.saveFile(name, b64)); return; } catch (e) { }
    }
    const blob = new Blob([data], { type: mime || 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('已导出');
  }
  // 备份用设置副本：AI Key 不随备份落盘/外发；旧数据若残留 stt 字段也整体剔除（STT 已内置，不进设置/备份）
  function backupSafeSettings(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const ai = Object.assign({}, s.ai && typeof s.ai === 'object' && !Array.isArray(s.ai) ? s.ai : {}, { apiKey: '' });
    const out = Object.assign({}, s, { ai });
    delete out.stt;
    return out;
  }
  // 导出含聊天图片（存在 IndexedDB 里），导入时原样写回
  async function exportJson() {
    const media = await exportChatImages();
    // API Key 不随备份落盘/外发；导入时若备份里没有 Key，会保留本机已有的 Key
    const safeSettings = backupSafeSettings(state.settings);
    downloadFile(`记账备份_${todayStr()}.json`, JSON.stringify(Object.assign({}, state, { settings: safeSettings, media }), null, 2));
  }
  // CSV 文本单元格：统一加引号并转义引号；用户可写内容以 = + - @ 或制表/换行开头时前置单引号，防 Excel 公式注入
  function csvText(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  // 金额由程序生成（负数支出以 - 开头），保持纯数值，不做公式前缀
  function csvNumber(v) { return '"' + String(v ?? '').replace(/"/g, '""') + '"'; }
  function buildCsv(records, ledgers, nameOf) {
    const rows = [['日期', '类型', '大类', '子账本', '金额', '备注'].map(csvText).join(',')];
    const sorted = [...records].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (const r of sorted) {
      const l = ledgers.find(x => x.id === r.ledgerId);
      const amount = (r.type === 'income' ? '' : '-') + money(r.amount);
      rows.push([
        csvText(r.date),
        csvText(r.type === 'income' ? '收入' : '支出'),
        csvText(r.type === 'income' ? (r.incomeCat || '其他') : nameOf(r.categoryId)),
        csvText(l ? nameOf(l.categoryId) : ''),
        csvNumber(amount),
        csvText(r.note || '')
      ].join(','));
    }
    return rows.join('\r\n');
  }
  function exportCsv() {
    downloadFile(`记账流水_${todayStr()}.csv`, buildCsv(state.records, state.ledgers, catName), 'text/csv', true);
  }
  function importJson() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        (async () => {
          let data;
          try {
            // 兼容旧版带 BOM 头的备份文件
            data = JSON.parse(String(rd.result).replace(/^\uFEFF/, ''));
            if (!data || typeof data !== 'object' || !Array.isArray(data.records) || !data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) throw new Error('bad');
          } catch (e) { toast('备份文件格式不对'); return; }
          if (!confirm(`备份包含 ${data.records.length} 条流水，导入会覆盖当前数据，确定吗？`)) return;

          const prevState = state;
          let oldMedia = {};
          try { oldMedia = await exportChatImages(); } catch (e) { }
          try {
            const clean = Object.assign({}, data); delete clean.media;
            const localKey = prevState.settings?.ai?.apiKey || '';
            state = clean;
            // 新版备份默认不带 Key；本机已有 Key 时保留，避免导出/导入后要重新填
            if (!state.settings.ai || typeof state.settings.ai !== 'object' || Array.isArray(state.settings.ai)) state.settings.ai = {};
            if (!state.settings.ai.apiKey && localKey) state.settings.ai.apiKey = localKey;
            // 先在内存里完整校验/规范化，再动本机数据与图片库
            const report = normalizeState();
            // 清空本机图片库，再按备份恢复；旧版备份（图片直存在消息里）由迁移逻辑转存
            await clearImageStore();
            await importChatImages(data.media);
            await migrateChatImages();
            resetUiForDataChange();
            if (!save()) throw new Error('save');
            applyTheme(); renderChat(); renderSettings(); renderPendingImages(); syncSendBtn();
            toast(report.droppedRecords ? `导入成功（已忽略 ${report.droppedRecords} 条无效流水）` : '导入成功');
          } catch (e) {
            // 任一步失败都恢复导入前的内存数据、图片库与本地存储
            state = prevState;
            try { await clearImageStore(); await importChatImages(oldMedia); } catch (e2) { }
            try { save(); } catch (e3) { }
            resetUiForDataChange(); applyTheme(); renderChat(); renderSettings(); renderPendingImages(); syncSendBtn();
            toast('导入失败，已保留原数据');
          }
        })();
      };
      rd.readAsText(f);
    };
    inp.click();
  }

  // ---------- AI ----------
  function aiEndpoint(baseUrl) {
    let u = (baseUrl || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(u)) return u;
    if (!/\/v\d+[a-z0-9-]*$/i.test(u)) u += '/v1';
    return u + '/chat/completions';
  }
  function aiErrText(e) {
    if (e.name === 'AbortError') return '请求超时';
    if (e.httpStatus === 401 || e.httpStatus === 403) return 'Key 无效或无权限';
    if (e.httpStatus) return 'HTTP ' + e.httpStatus;
    if (e.message === 'empty') return '未返回有效内容';
    if (e instanceof SyntaxError) return 'AI 返回格式异常';
    return '网络错误';
  }
  function aiUserContent(text, images) {
    if (!images || !images.length) return text;
    return [{ type: 'text', text }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))];
  }
  async function aiParse(text, images) {
    const ai = state.settings.ai;
    // 用户词提示：语料库优先，其次是选类时自动记住的词
    const customWords = {};
    for (const [cid, words] of Object.entries(state.learned || {})) if (CATEGORY_MAP[cid] && !CATEGORY_MAP[cid].system) customWords[cid] = [...(words || [])];
    for (const [cid, words] of Object.entries(state.catKeywords || {})) if (CATEGORY_MAP[cid] && words && words.length) customWords[cid] = [...new Set([...(customWords[cid] || []), ...words])];
    const learnedText = Object.entries(customWords).map(([cid, words]) => `${CATEGORY_MAP[cid].name}:${words.join('、')}`).join('\n');
    const sys = `你是记账解析器。今天日期${todayStr()}。把用户的话解析成 JSON：{"items":[{"type":"expense或income","amount":数字,"category":"${CATEGORIES.map(c => c.name).join('|')}之一(收入为null)","date":"YYYY-MM-DD(默认今天,昨天前天等相对今天)","note":"简短备注"}]}。一次多笔就返回多个 item。无法解析返回{"items":[]}。只输出 JSON。` +
      (learnedText ? `\n用户自定义分类词（命中优先归入对应大类）：\n${learnedText}` : '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await fetch(aiEndpoint(ai.baseUrl), {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ai.apiKey },
        body: JSON.stringify({ model: ai.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: aiUserContent(text, images) }], temperature: 0 })
      });
      if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
      const data = await resp.json();
      const content = data.choices?.[0]?.message?.content || '';
      const json = JSON.parse(content.replace(/```json|```/g, '').trim());
      const items = (json.items || []).filter(i => i && Number.isFinite(Number(i.amount)) && Number(i.amount) > 0).map(i => ({
        type: i.type === 'income' ? 'income' : 'expense',
        amount: Math.round(Number(i.amount) * 100) / 100,
        // 类别非法时回退本地匹配（含用户学习词），日期非法时用本地日期解析
        categoryId: i.type === 'income' ? null : (CATEGORIES.find(c => c.name === i.category)?.id || Parser.matchCategory((i.note || '') + ' ' + text, state.learned, state.catKeywords).catId || null),
        candidates: [], date: Parser.isValidDate(i.date) ? i.date : Parser.parseDate(text), note: clipNote(i.note)
      }));
      if (!items.length) throw new Error('empty');
      return { kind: 'records', items };
    } finally { clearTimeout(timer); }
  }
  function isAiConversation(text) {
    return /总结|汇总|分析|建议|回顾|报告|趋势|花在哪|花了多少|消费情况|结余|预算|省钱|怎么|如何|为什么|推荐|评价|计划|你好|在吗|谢谢|聊聊/.test(text);
  }
  function aiBillContext() {
    const cs = currentCycle();
    const recs = cycleRecords(cs);
    const year = todayStr().slice(0, 4);
    const yearRecs = state.records.filter(r => r.date.startsWith(year + '-'));
    const catTotals = CATEGORIES.map(c => {
      const list = recs.filter(r => r.type === 'expense' && r.categoryId === c.id);
      const amount = list.reduce((n, r) => n + r.amount, 0);
      return amount ? `${c.name}:${money(amount)}元/${list.length}笔` : '';
    }).filter(Boolean).join('；') || '暂无支出';
    const recent = [...state.records].slice(-150).reverse().map(r => {
      const cat = r.type === 'income' ? (r.incomeCat || '收入') : catName(r.categoryId);
      return `${r.date}|${r.type === 'income' ? '收入' : '支出'}|${cat}|${money(r.amount)}元|${r.note || '无备注'}`;
    }).join('\n') || '暂无流水';
    const ledgers = state.ledgers.map(l => {
      const used = ledgerSpent(l, cs);
      return `${l.name || catName(l.categoryId)}:额度${money(l.budget || 0)}元,已用${money(used)}元`;
    }).join('；') || '未设置';
    return `今天：${todayStr()}\n本期：${cycleLabel(cs)}\n本期期初余额：${money(cycleBase(cs))}元（期初余额只计入最早一期）\n本期支出：${money(sum(recs, 'expense'))}元\n本期收入：${money(sum(recs, 'income'))}元\n本期结余：${money(cycleBalance(cs))}元\n本年支出：${money(sum(yearRecs, 'expense'))}元\n本年收入：${money(sum(yearRecs, 'income'))}元\n本期分类：${catTotals}\n子账本：${ledgers}\n最近流水（最多150条）：\n${recent}`;
  }
  async function aiAnswer(text, images) {
    const ai = state.settings.ai;
    const sys = '你是记账 App 里的 AI 助手，回答风格和兴趣偏向账单，包括记账、收支总结、消费分析和预算建议。用户可以聊任何话题，请按用户的需求自由回答，不限制回答的主题、长度、结构或形式。以下本地账单数据仅供需要时参考：\n' + aiBillContext();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const resp = await fetch(aiEndpoint(ai.baseUrl), {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ai.apiKey },
        body: JSON.stringify({ model: ai.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: aiUserContent(text, images) }], temperature: 0.4 })
      });
      if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
      const data = await resp.json();
      const content = (data.choices?.[0]?.message?.content || '').trim();
      if (!content) throw new Error('empty');
      return content;
    } finally { clearTimeout(timer); }
  }
  async function fetchAiModels() {
    const ai = state.settings.ai;
    if (!ai.baseUrl || !ai.apiKey) { toast('先填接口地址和 API Key'); return []; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const endpoint = aiEndpoint(ai.baseUrl).replace(/\/chat\/completions$/, '/models');
      const seen = new Set(), all = [];
      let cursor = null, pages = 0;
      // 有些平台/中转的模型列表是分页的（has_more + last_id/after），只请求一次会少一截
      while (pages < 50) {
        const u = new URL(endpoint);
        u.searchParams.set('limit', '1000');
        if (cursor) { u.searchParams.set('after', cursor); u.searchParams.set('after_id', cursor); }
        const resp = await fetch(u.toString(), { method: 'GET', signal: ctrl.signal, headers: { 'Authorization': 'Bearer ' + ai.apiKey } });
        if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
        const data = await resp.json();
        const list = Array.isArray(data) ? data : (data.data || data.models || []);
        const page = list.map(m => typeof m === 'string' ? m : (m.id || m.name)).filter(Boolean);
        for (const name of page) if (!seen.has(name)) { seen.add(name); all.push(name); }
        const next = !Array.isArray(data) && data ? (data.last_id || data.lastId || data.next_after || (typeof data.next === 'string' ? data.next : null)) : null;
        const more = !Array.isArray(data) && data && (data.has_more === true || data.hasMore === true || (next && page.length >= 100));
        pages++;
        if (!more || !next || next === cursor || !page.length) break;
        cursor = String(next);
      }
      return all.sort((a, b) => a.localeCompare(b));
    } finally { clearTimeout(timer); }
  }
  async function testAi() {
    const ai = state.settings.ai;
    if (!ai.baseUrl || !ai.apiKey || !ai.model) { toast('先把地址、Key、模型名填好'); return; }
    toast('测试中…');
    try {
      const r = await aiParse('午饭 15 元');
      toast(r.items?.length ? '连接成功，AI 识别正常' : '连接成功');
    } catch (e) {
      if (e.message === 'empty') { toast('已连接，但没返回有效解析，请检查模型名'); return; }
      toast('连接失败：' + aiErrText(e));
    }
  }

  // ---------- 弹层 ----------
  function openModal(html) { $('#modal-root').innerHTML = html; $('.modal-mask').addEventListener('click', (e) => { if (e.target.classList.contains('modal-mask')) closeModal(); }); }
  function closeModal() {
    const mask = $('.modal-mask');
    if (!mask) { $('#modal-root').innerHTML = ''; return; }
    mask.classList.add('closing');
    setTimeout(() => { $('#modal-root').innerHTML = ''; }, 190);
  }

  // ---------- 周期切换 / 删除历史周期 ----------
  function pickCycle() {
    let editing = false;
    const html = `<div class="modal-mask"><div class="modal cycle-modal">
      <div class="cycle-modal-head"><h2>选择周期</h2><button class="mini-btn cycle-edit-btn" id="cycle-edit-btn" type="button">编辑</button></div>
      <div id="cycle-list"></div>
      <div class="modal-btns"><button class="btn-ghost" id="c-close">关闭</button></div></div></div>`;
    openModal(html);

    const drawList = () => {
      const list = cycleList();
      const cur = currentCycle();
      const editBtn = $('#cycle-edit-btn');
      editBtn.textContent = editing ? '完成' : '编辑';
      editBtn.setAttribute('aria-pressed', editing ? 'true' : 'false');
      editBtn.setAttribute('aria-label', editing ? '完成编辑周期' : '编辑周期');
      $('#cycle-list').innerHTML = list.map(cs => {
        const current = cs === cur;
        const action = editing
          ? (current ? '<span class="mini-btn cycle-current-tag">当前</span>'
            : `<button class="cycle-del" data-del-cycle="${cs}" type="button" aria-label="删除周期 ${cycleLabel(cs)}" title="删除这个周期">×</button>`)
          : `<button class="mini-btn" data-cycle="${cs}" type="button">${activeCycle() === cs ? '当前' : '查看'}</button>`;
        return `<div class="set-row cycle-row${current ? ' is-current' : ''}" data-cycle-row="${cs}"><span>${current ? '本期' : '历史'} · ${cycleLabel(cs)}</span>${action}</div>`;
      }).join('');
      $$('#cycle-list [data-cycle]').forEach(b => b.onclick = () => { ui.cycleStart = b.dataset.cycle; closeModal(); renderLedger(); });
      $$('#cycle-list [data-del-cycle]').forEach(b => b.onclick = () => askDeleteCycle(b.dataset.delCycle));
    };

    const askDeleteCycle = (cs) => {
      if (cs === currentCycle()) return;
      const recs = cycleRecords(cs);
      const income = sum(recs, 'income'), expense = sum(recs, 'expense');
      const manual = state.piggy && Array.isArray(state.piggy.logs)
        ? state.piggy.logs.filter(x => x && ['in', 'external', 'out'].includes(x.type) && Number.isFinite(new Date(Number(x.at)).getTime()) && cycleStartFor(fmtDate(new Date(Number(x.at)))) === cs)
        : [];
      let detail = recs.length
        ? `将删除这个周期的 ${recs.length} 笔流水（收入 ${money(income)} 元，支出 ${money(expense)} 元）。`
        : '这个周期没有流水，将从周期列表中移除。';
      if (manual.length) detail += `\n周期内 ${manual.length} 笔储蓄罐手动存取记录也会一并撤销。`;
      if (!confirm(`删除 ${cycleLabel(cs)} 这个周期？\n\n${detail}\n储蓄罐会按剩余流水重新对账，删除后无法恢复。`)) return;
      const result = deleteCycleData(cs);
      if (!result) { toast('当前周期不能删除'); return; }
      if (ui.cycleStart === cs) { ui.cycleStart = null; ui.flowSearch = ''; }
      ui.statsCycleIdx = 0;
      save();
      renderLedger();
      drawList();
      toast(`已删除 ${cycleLabel(cs)} 周期`);
    };

    $('#cycle-edit-btn').onclick = () => { editing = !editing; drawList(); };
    $('#c-close').onclick = closeModal;
    drawList();
  }

  // ---------- 聊天消息长按复制 ----------
  function copyText(t) {
    if (!t) return;
    // 原生剪贴板最可靠；浏览器预览走 execCommand / clipboard
    try { if (window.Android && Android.copyText) { Android.copyText(t); toast('已复制'); return; } } catch (e) {}
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    if (ok) { toast('已复制'); return; }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(t).then(() => toast('已复制')).catch(() => toast('复制失败'));
    } else toast('复制失败');
  }
  let pressTimer = null;
  function bindLongPress(listEl) {
    const start = (e) => {
      const msg = e.target.closest('.msg');
      if (!msg) return;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => copyText(msg.innerText.trim()), 500);
    };
    const cancel = () => clearTimeout(pressTimer);
    listEl.addEventListener('touchstart', start, { passive: true });
    listEl.addEventListener('touchend', cancel, { passive: true });
    listEl.addEventListener('touchcancel', cancel, { passive: true });
    listEl.addEventListener('touchmove', cancel, { passive: true });
    listEl.addEventListener('mousedown', start);
    listEl.addEventListener('mouseup', cancel);
    listEl.addEventListener('mouseleave', cancel);
  }
  bindLongPress($('#chat-list'));

  // ---------- 手势：跟手拖动 + 半页阈值吸附 ----------
  function vibrationParams(ms) {
    const percent = state.settings.vibrationStrength ?? 100;
    return {
      percent,
      ms: Math.round(ms * Math.max(1, percent / 100)),
      amplitude: Math.round(Math.min(100, Math.max(0, percent)) * 2.55)
    };
  }
  function haptic(ms) {
    ms = ms || 30;
    const v = vibrationParams(ms);
    if (v.percent <= 0) return;
    let done = false;
    try { if (window.Android && Android.vibrate) { Android.vibrate(v.ms, v.amplitude); done = true; } } catch (e) {}
    if (!done) { try { if (navigator.vibrate) navigator.vibrate(v.ms); } catch (e) {} }
  }
  const go = (v, dir) => { haptic(30); show(v, dir); };

  const MAIN_VIEWS = ['chat', 'ledger', 'piggy'];
  let touchX = 0, touchY = 0, touchStartTime = 0, touching = false;
  let dragging = false, dragFrom = null, dragTo = null, dragTarget = '', dragDir = 0, dragDx = 0;
  let dragPreviewTarget = '';
  let suppressClick = false;

  // 循环：记账 → 账本 → 储蓄罐 → 记账（右滑反向；设置由顶栏齿轮打开，不参与滑动循环）
  function dragDestination(view, dx) {
    const i = MAIN_VIEWS.indexOf(view);
    if (i < 0) return null;
    return MAIN_VIEWS[(i + (dx < 0 ? 1 : -1) + MAIN_VIEWS.length) % MAIN_VIEWS.length];
  }
  function prepareDrag(dx) {
    dragTarget = dragDestination(ui.view, dx);
    dragFrom = $('#view-' + ui.view);
    dragTo = dragTarget ? $('#view-' + dragTarget) : null;
    if (!dragFrom || !dragTo) return false;
    dragDir = dx < 0 ? 1 : -1;
    renderView(dragTarget);
    dragFrom.classList.add('anim');
    dragTo.classList.add('active', 'anim');
    for (const el of [dragFrom, dragTo]) {
      el.style.transition = 'none';
      el.style.zIndex = '1';
    }
    dragFrom.style.transform = 'translateX(0)';
    dragTo.style.transform = `translateX(${dragDir * 100}%)`;
    return true;
  }
  function pageWidth(el) { return el?.clientWidth || window.innerWidth || 360; }
  function updateDragPreview(target) {
    if (dragPreviewTarget === target) return;
    dragPreviewTarget = target;
    renderTabs(target);
  }
  function moveDrag(dx) {
    const w = pageWidth(dragFrom);
    const sensitivity = (220 - (state.settings.swipeThreshold || 80)) / 2;
    // 跟手倍率 0.6–1.5：低灵敏度明显沉稳，高灵敏度页面移动更快
    const gain = 0.5 + sensitivity / 100;
    dragDx = Math.max(-w, Math.min(w, dx * gain));
    dragFrom.style.transform = `translateX(${dragDx}px)`;
    dragTo.style.transform = `translateX(${dragDir * w + dragDx}px)`;
    // 拖动越过吸附阈值就实时把顶栏高亮切到目标页；拉回阈值内恢复当前页
    const threshold = w * (state.settings.snapPercent || 22) / 100;
    updateDragPreview(Math.abs(dragDx) >= threshold ? dragTarget : ui.view);
  }
  function blockDragClick() {
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
  }
  document.addEventListener('click', (e) => {
    if (!suppressClick) return;
    e.preventDefault(); e.stopPropagation(); suppressClick = false;
  }, true);

  function finishDrag(commit) {
    if (!dragging || !dragFrom || !dragTo) return;
    const from = dragFrom, to = dragTo, dir = dragDir, target = dragTarget;
    const w = pageWidth(from);
    dragging = false; touching = false; animating = true;
    blockDragClick();
    const tr = 'transform .24s cubic-bezier(.2,.72,.25,1)';
    from.style.transition = tr; to.style.transition = tr;
    from.style.transform = `translateX(${commit ? -dir * w : 0}px)`;
    to.style.transform = `translateX(${commit ? 0 : dir * w}px)`;
    if (commit) { ui.view = target; renderTabs(); haptic(30); }
    else renderTabs();
    dragPreviewTarget = '';
    setTimeout(() => {
      from.classList.remove('anim');
      to.classList.remove('anim');
      if (commit) from.classList.remove('active');
      else to.classList.remove('active');
      for (const el of [from, to]) {
        el.style.removeProperty('transition');
        el.style.removeProperty('transform');
        el.style.removeProperty('z-index');
      }
      dragFrom = dragTo = null; dragTarget = ''; dragDir = 0; dragDx = 0;
      animating = false;
    }, 250);
  }

  document.addEventListener('touchstart', (e) => {
    if (!e.touches || !e.touches.length || animating || $('.modal-mask') || !MAIN_VIEWS.includes(ui.view)) return;
    // 表单、按钮、快捷预设与分段控件：保留自身点击/横滑，不启动页面拖动
    if (e.target.closest && e.target.closest('input, textarea, select, button, .quick-presets, .seg')) return;
    touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
    touchStartTime = performance.now();
    touching = true; dragging = false; dragDx = 0;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!touching || !e.touches || !e.touches.length) return;
    const dx = e.touches[0].clientX - touchX;
    const dy = e.touches[0].clientY - touchY;
    if (!dragging) {
      // 原灵敏度设置现在控制启动跟手的死区（约 4–24px）
      const slop = Math.max(4, Math.min(24, (state.settings.swipeThreshold || 80) / 5));
      if (Math.max(Math.abs(dx), Math.abs(dy)) < slop) return;
      if (Math.abs(dy) > Math.abs(dx)) { touching = false; return; }
      if (!prepareDrag(dx)) { touching = false; return; }
      dragging = true;
    }
    e.preventDefault();
    moveDrag(dx);
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if (dragging) {
      e.preventDefault();
      const w = pageWidth(dragFrom);
      const elapsed = Math.max(1, performance.now() - touchStartTime);
      const velocity = Math.abs(dragDx) / elapsed;
      // 灵敏度控制轻滑所需速度：100% 最易触发，10% 只接受很快的短滑
      const quickSpeed = 0.12 + (state.settings.swipeThreshold || 80) / 180;
      const passedDistance = Math.abs(dragDx) >= w * (state.settings.snapPercent || 22) / 100;
      finishDrag(passedDistance || (Math.abs(dragDx) > 12 && velocity >= quickSpeed));
      return;
    }
    touching = false; dragDx = 0;
  }, { passive: false });
  document.addEventListener('touchcancel', () => {
    if (dragging) finishDrag(false);
    touching = false; dragDx = 0;
  }, { passive: false });

  // ---------- 事件绑定 ----------
  $$('#top-tabs .page-tab').forEach(s => s.onclick = () => { if (s.dataset.v !== activeTabFor(ui.view)) go(s.dataset.v); else if (s.dataset.v === 'ledger' && ui.view !== 'ledger') go('ledger'); });
  window.addEventListener('resize', () => { layoutCycleTabs(); renderTabs(); });
  $('#btn-open-settings').onclick = () => show('settings');
  $('#btn-settings-back').onclick = () => show('ledger');
  $('#btn-budget-back').onclick = () => show('ledger');
  $('#btn-cats-back').onclick = () => show('budget');
  $('#btn-stats-back').onclick = () => show('ledger');
  $('#btn-cycle').onclick = pickCycle;
  $('#btn-add-ledger').onclick = () => openLedgerModal();
  function syncSendBtn() { $('#btn-send').disabled = !$('#chat-input').value.trim() && !ui.pendingImages.length; }
  $('#btn-chat-image').innerHTML = uiIcon('image', 23);
  $('#btn-chat-image').onclick = () => $('#chat-image-input').click();
  $('#chat-image-input').addEventListener('change', (e) => addChatImages(e.target.files));
  renderPendingImages();
  $('#chat-input').addEventListener('input', syncSendBtn);
  syncSendBtn();
  $('#btn-send').onclick = sendChat;
  $('#chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
  $('#flow-search').addEventListener('input', (e) => { ui.flowSearch = e.target.value; renderFlow(cycleRecords(activeCycle())); });

  // 统计页交互
  $$('#stats-seg button').forEach(b => b.onclick = () => { ui.statsRange = b.dataset.r; if (ui.statsRange === 'custom' && !$('#stats-from').value) { $('#stats-from').value = currentCycle(); $('#stats-to').value = todayStr(); } renderStats(); });
  $$('#stats-metric button').forEach(b => b.onclick = () => { ui.statsMetric = b.dataset.m; renderStats(); });
  $('#stats-from').onchange = renderStats;
  $('#stats-to').onchange = renderStats;
  $('#stats-transfer-toggle').onclick = () => { state.settings.statsExcludeTransfer = !state.settings.statsExcludeTransfer; save(); renderStats(); toast(state.settings.statsExcludeTransfer ? '统计已排除储蓄罐转账' : '统计已包含储蓄罐转账'); };
  $('#stats-range-label').onclick = () => {
    if (ui.statsRange === 'month') pickCycleStats();
    else if (ui.statsRange === 'week') pickWeek();
    else if (ui.statsRange === 'year') pickYear();
  };
  $('#btn-copy-stats').innerHTML = uiIcon('copy', 21);
  $('#btn-copy-stats').onclick = copyStats;
  // 生成当前范围的文字小结并复制
  function copyStats() {
    const { from, to } = statsRange();
    const recs = filterT(state.records.filter(r => r.date >= from && r.date <= to));
    const exp = sum(recs, 'expense'), inc = sum(recs, 'income');
    const cs = cycleList()[ui.statsCycleIdx] || currentCycle();
    const bal = (ui.statsRange === 'month' ? cycleBase(cs) : 0) + inc - exp;
    const lines = [`【记账小结】${rangeLabel().replace(' ▾', '')}${exclTransfer() ? '（不含储蓄罐转账）' : ''}`, `${from} ~ ${to}`, `支出 ${money(exp)} · 收入 ${money(inc)} · 结余 ${money(bal)}`];
    const trendText = $('#stats-summary .trend')?.textContent?.trim();
    if (trendText) lines.push('对比' + trendText.replace(/^ · /, '：'));
    const top3 = recs.filter(r => r.type === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 3);
    if (top3.length) lines.push('花销前三：' + top3.map(r => `${r.note || catName(r.categoryId)} ${money(r.amount)}`).join('、'));
    const byCat = {};
    for (const r of recs.filter(r => r.type === 'expense')) byCat[r.categoryId] = (byCat[r.categoryId] || 0) + r.amount;
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (cats.length) lines.push('大类前三：' + cats.map(([c, v]) => `${catName(c)} ${money(v)}`).join('、'));
    const text = lines.join('\n');
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { }
      ta.remove();
      if (ok) toast('小结已复制，去粘贴吧');
      else openModal(`<div class="modal-mask"><div class="modal"><h2>本期小结（长按全选复制）</h2><div class="form-row"><textarea style="width:100%;min-height:220px;background:var(--bg);border:none;border-radius:14px;padding:14px;font-size:14px;color:var(--text)">${esc(text)}</textarea></div><div class="modal-btns"><button class="btn-primary" onclick="document.querySelector('.modal-mask').classList.add('closing');setTimeout(()=>document.getElementById('modal-root').innerHTML='',190)">关闭</button></div></div></div>`);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast('小结已复制，去粘贴吧')).catch(fallback);
    else fallback();
  }
  function statsPick(title, items) {
    openModal(`<div class="modal-mask"><div class="modal"><h2>${title}</h2>
      ${items.map(x => `<div class="set-row" style="padding:14px 4px"><span>${x.label}</span><button class="mini-btn" data-k="${x.key}">${x.sel ? '当前 ✓' : '查看'}</button></div>`).join('')}
      <div class="modal-btns"><button class="btn-ghost" id="sp-close">关闭</button></div></div></div>`);
    $$('#modal-root [data-k]').forEach(b => b.onclick = () => { items.find(x => String(x.key) === b.dataset.k).fn(); closeModal(); renderStats(); });
    $('#sp-close').onclick = closeModal;
  }
  function pickCycleStats() {
    statsPick('选择周期', cycleList().map((cs, i) => ({ key: i, label: cycleLabel(cs), sel: i === ui.statsCycleIdx, fn: () => { ui.statsCycleIdx = i; } })));
  }
  function pickWeek() {
    const items = [];
    for (let i = 0; i < 8; i++) { const w = weekRange(-i); items.push({ key: -i, label: `${w.from} ~ ${w.to}${i === 0 ? '（本周）' : ''}`, sel: ui.statsWeekOffset === -i, fn: () => { ui.statsWeekOffset = -i; } }); }
    statsPick('选择周', items);
  }
  function pickYear() {
    const years = [...new Set([new Date().getFullYear(), ...state.records.map(r => +r.date.slice(0, 4))])].sort((a, b) => b - a);
    statsPick('选择年份', years.map(y => ({ key: y, label: `${y}年`, sel: ui.statsYear === y, fn: () => { ui.statsYear = y; } })));
  }

  // 启动：先打开图片库并把旧版聊天图片迁入 IndexedDB，再渲染聊天
  (async () => {
  await initImageStore();
  await migrateChatImages();
  applyTheme();
  renderTabs();
  settlePiggy();
  save(); // 首次启动/迁移后立即落盘规范化状态，后续测试与下次启动读到同一份数据
  $('#btn-open-settings').innerHTML = uiIcon('settings', 24);
  $('#btn-stats-back').innerHTML = uiIcon('back', 24);
  $('#btn-settings-back').innerHTML = uiIcon('back', 24);
  $('#btn-budget-back').innerHTML = uiIcon('back', 24);
  $('#btn-cats-back').innerHTML = uiIcon('back', 24);
  $('#btn-send').innerHTML = uiIcon('send', 26);
  // 连续记账天数小彩蛋：≥3 天时每天首次打开鼓励一句
  function streakDays() {
    const set = new Set(state.records.map(r => r.date));
    const d = new Date();
    if (!set.has(fmtDate(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (set.has(fmtDate(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  const streak = streakDays();
  if (streak >= 3 && state.settings.streakTipDate !== todayStr()) {
    state.settings.streakTipDate = todayStr();
    addMsg('bot', `已连续记账 ${streak} 天啦 🔥 继续保持，储蓄罐在向你招手～`);
    save();
  }
  renderChat();
  window.__APP_READY = true;
  })();

})();
