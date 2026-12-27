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

    // 记一笔快捷（支出/收入切换）
    $$('#quick-type button').forEach(b => b.classList.toggle('sel', b.dataset.t === ui.quickType));
    const qc = $('#quick-cats');
    qc.innerHTML = ui.quickType === 'expense'
      ? CATEGORIES.map(c => `<button class="quick-cat" data-cat="${esc(c.id)}">${catIconSvg(c, 46)}<span>${esc(c.name)}</span></button>`).join('')
      : `<button class="quick-cat" data-cat="__income">${iconSvg('income', 46)}<span>收入</span></button>`;
    $$('#quick-cats .quick-cat').forEach(b => b.onclick = () => openRecordModal(null, b.dataset.cat === '__income' ? 'income' : 'expense', b.dataset.cat === '__income' ? null : b.dataset.cat));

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
    }).join('') : `<div class="empty-hint">${q ? '没有匹配的流水。' : '这个周期还没有记录，回聊天页发一句“午饭 15”试试。'}</div>`;
    $$('#flow-list .flow-item').forEach(el => el.onclick = () => openRecordModal(state.records.find(r => r.id === el.dataset.id)));
    $$('#flow-list .flow-day-head .date').forEach(el => el.onclick = () => { ui.flowSearch = el.dataset.day; $('#flow-search').value = el.dataset.day; renderFlow(cycleRecords(activeCycle())); });
  }
