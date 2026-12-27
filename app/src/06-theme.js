  // ---------- 主题 ----------
  function isScheduledDark(now) {
    const s = state.settings;
    const toMin = (v, fallback) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(v || '');
      if (!m) return fallback;
      return Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]);
    };
    const start = toMin(s.darkStart, 22 * 60), end = toMin(s.darkEnd, 7 * 60);
    const cur = now.getHours() * 60 + now.getMinutes();
    if (start === end) return true; // 起止相同：全天深色
    return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
  }
  function applyTheme() {
    const s = state.settings;
    document.body.dataset.theme = s.theme;
    let mode = s.mode;
    if (mode === 'system') mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    if (mode === 'scheduled') mode = isScheduledDark(new Date()) ? 'dark' : 'light';
    document.body.dataset.mode = mode;
    if (window.Android && Android.setStatusBar) {
      const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim();
      try { Android.setStatusBar(bg, mode === 'light'); } catch (e) { }
    }
    syncScheduledThemeTimer();
  }
  // 只有“定时深色”且页面可见时才需要每 30 秒检查一次；切后台/隐藏时清掉定时器
  let scheduledThemeTimer = null;
  function stopScheduledThemeTimer() {
    if (scheduledThemeTimer) { clearInterval(scheduledThemeTimer); scheduledThemeTimer = null; }
  }
  function syncScheduledThemeTimer() {
    const need = state.settings.mode === 'scheduled' && !document.hidden;
    if (need && !scheduledThemeTimer) {
      scheduledThemeTimer = setInterval(() => { if (!document.hidden && state.settings.mode === 'scheduled') applyTheme(); }, 30000);
    } else if (!need) {
      stopScheduledThemeTimer();
    }
  }
  // 页面隐藏/切后台：停掉定时主题检查与储蓄罐动画，立即释放帧位图
  function onAppHidden() {
    stopScheduledThemeTimer();
    if (typeof pausePiggyForBackground === 'function') pausePiggyForBackground();
  }
  // 回到前台：恢复主题（按需重启定时器）与储蓄罐动画
  function onAppVisible() {
    applyTheme();
    if (typeof resumePiggyAfterBackground === 'function') resumePiggyAfterBackground();
  }
  window.__appPause = onAppHidden;
  window.__appResume = onAppVisible;
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  document.addEventListener('visibilitychange', () => { if (document.hidden) onAppHidden(); else onAppVisible(); });
  window.addEventListener('pagehide', onAppHidden);
  window.addEventListener('pageshow', onAppVisible);
