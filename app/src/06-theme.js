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
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  // 前台每 30 秒检查一次，跨过设定时间后无需重启即可自动切换
  setInterval(() => { if (state.settings.mode === 'scheduled') applyTheme(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) applyTheme(); });
