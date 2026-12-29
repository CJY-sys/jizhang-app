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
