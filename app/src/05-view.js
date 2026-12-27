  // ---------- 视图切换（带平移动画） ----------
  const VIEW_ORDER = { chat: 0, ledger: 1, piggy: 2, stats: 3, settings: 4, budget: 5, cats: 6 };
  let animating = false;
  function renderTabs() {
    $$('.page-tab').forEach(s => {
      const on = s.dataset.v === ui.view;
      s.classList.toggle('on', on);
      s.classList.toggle('hl', on);
    });
  }
  function renderView(view) {
    if (view !== 'piggy') stopPiggyAnim();
    if (view === 'ledger') renderLedger();
    if (view === 'piggy') renderPiggy();
    if (view === 'stats') renderStats();
    if (view === 'settings') renderSettings();
    if (view === 'budget') renderBudget();
    if (view === 'cats') renderCats();
    if (view === 'chat') scrollChat();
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
