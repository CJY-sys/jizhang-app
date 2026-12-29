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
