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

  const MAIN_VIEWS = ['chat', 'ledger', 'piggy', 'settings'];
  let touchX = 0, touchY = 0, touchStartTime = 0, touching = false;
  let dragging = false, dragFrom = null, dragTo = null, dragTarget = '', dragDir = 0, dragDx = 0;
  let dragPreviewTarget = '';
  let suppressClick = false;

  // 循环：记账 → 账本 → 储蓄罐 → 设置 → 记账（右滑反向）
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
    renderTabs(target, false);
  }
  function moveDrag(dx) {
    const w = pageWidth(dragFrom);
    const sensitivity = (220 - (state.settings.swipeThreshold || 80)) / 2;
    // 跟手倍率 0.6–1.5：低灵敏度明显沉稳，高灵敏度页面移动更快
    const gain = 0.5 + sensitivity / 100;
    dragDx = Math.max(-w, Math.min(w, dx * gain));
    dragFrom.style.transform = `translateX(${dragDx}px)`;
    dragTo.style.transform = `translateX(${dragDir * w + dragDx}px)`;
    // 拖动越过吸附阈值就实时把顶栏高亮/居中切到目标页；拉回阈值内恢复当前页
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
    if (commit) { ui.view = target; renderTabs(undefined, true); haptic(30); }
    else renderTabs(undefined, false);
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
