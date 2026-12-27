  // ---------- 事件绑定 ----------
  $$('.page-tab').forEach(s => s.onclick = () => { if (s.dataset.v !== ui.view) go(s.dataset.v); });
  $('#btn-open-settings').onclick = () => show('settings');
  $('#btn-open-settings2').onclick = () => show('settings');
  $('#btn-open-settings3').onclick = () => show('settings');
  $('#btn-settings-back').onclick = () => show('ledger');
  $('#btn-budget-back').onclick = () => show('ledger');
  $('#btn-cats-back').onclick = () => show('budget');
  $('#btn-stats-back').onclick = () => show('ledger');
  $('#btn-cycle').onclick = pickCycle;
  $('#btn-add-ledger').onclick = () => openLedgerModal();
  $('#btn-fab').onclick = () => openRecordModal();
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
  $$('#quick-type button').forEach(b => b.onclick = () => { ui.quickType = b.dataset.t; renderLedger(); });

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
  $('#btn-open-settings2').innerHTML = uiIcon('settings', 24);
  $('#btn-open-settings3').innerHTML = uiIcon('settings', 24);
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
