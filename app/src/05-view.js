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
