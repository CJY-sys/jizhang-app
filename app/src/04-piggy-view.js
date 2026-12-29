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
