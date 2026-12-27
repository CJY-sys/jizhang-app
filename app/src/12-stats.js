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
