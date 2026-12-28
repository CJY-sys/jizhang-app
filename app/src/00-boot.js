  // 主逻辑：状态、周期、聊天、账本、统计、设置、备份、AI 接口
  const LS_KEY = 'ledgerApp.v1';
  // 外接 STT 默认配置：库主可在此预置 endpoint / model / apiKey 让用户开箱即用；默认留空（无真实密钥）。
  // 安全提示：写进前端包的 Key 可被提取，仅适合库主自有受控场景；用户自填的 Key 只存本机且不写入备份。
  const STT_DEFAULT_CONFIG = { baseUrl: '', model: '', apiKey: '', language: 'zh' };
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
      settings: { resetDay: 1, cycleAnchor: null, theme: 'yellow', mode: 'system', darkStart: '22:00', darkEnd: '07:00', hideBalance: false, tipDismissed: null, initialBalance: 0, swipeThreshold: 80, snapPercent: 22, vibrationStrength: 100, progressMode: 'used', statsExcludeTransfer: false, ai: { enabled: false, baseUrl: '', apiKey: '', model: '' }, stt: Object.assign({}, STT_DEFAULT_CONFIG) },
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
    // 外接 STT 配置（旧数据缺字段自动补默认；库主内置默认值作兜底）
    const rawStt = rawSettings.stt && typeof rawSettings.stt === 'object' && !Array.isArray(rawSettings.stt) ? rawSettings.stt : {};
    const sttPick = (v, d) => { const x = String(v ?? '').trim(); return x || String(d ?? '').trim(); };
    s.stt = {
      baseUrl: sttPick(rawStt.baseUrl, STT_DEFAULT_CONFIG.baseUrl),
      model: sttPick(rawStt.model, STT_DEFAULT_CONFIG.model),
      apiKey: sttPick(rawStt.apiKey, STT_DEFAULT_CONFIG.apiKey),
      language: rawStt.language === undefined || rawStt.language === null ? String(STT_DEFAULT_CONFIG.language ?? 'zh') : String(rawStt.language).trim()
    };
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
