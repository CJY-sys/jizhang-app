  // ---------- 周期 ----------
  function cycleStartFor(dateStr) {
    const rd = state.settings.resetDay;
    const d = new Date(dateStr + 'T00:00:00');
    const anchor = state.settings.cycleAnchor;
    if (anchor && dateStr >= anchor) {
      const next = nextResetAfter(anchor);
      if (dateStr < next) return anchor;
    }
    if (d.getDate() >= rd) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(rd)}`;
    const p = new Date(d.getFullYear(), d.getMonth() - 1, rd);
    return fmtDate(p);
  }
  function nextResetAfter(startStr) {
    const rd = state.settings.resetDay;
    const d = new Date(startStr + 'T00:00:00');
    if (startStr === state.settings.cycleAnchor) {
      const n = new Date(d.getFullYear(), d.getMonth(), rd);
      if (fmtDate(n) <= startStr) n.setMonth(n.getMonth() + 1);
      return fmtDate(n);
    }
    const n = new Date(d.getFullYear(), d.getMonth() + 1, rd);
    const next = fmtDate(n);
    // 手动“开始新一期”可能落在某个自然周期中间：锚点之前的那个周期到锚点前一天为止，
    // 否则锚点当期会和它之前的自然周期重叠，同一批流水被结转两次。
    const anchor = state.settings.cycleAnchor;
    if (anchor && startStr < anchor && anchor < next) return anchor;
    return next;
  }
  function cycleEnd(startStr) { const n = new Date(nextResetAfter(startStr) + 'T00:00:00'); n.setDate(n.getDate() - 1); return fmtDate(n); }
  function currentCycle() { return cycleStartFor(todayStr()); }
  function activeCycle() { return ui.cycleStart || currentCycle(); }
  function cycleRecords(startStr) {
    const end = nextResetAfter(startStr);
    return state.records.filter(r => r.date >= startStr && r.date < end);
  }
  function cycleLabel(startStr) {
    const end = cycleEnd(startStr);
    return `${startStr.slice(5).replace('-', '/')} – ${end.slice(5).replace('-', '/')}`;
  }
  function cycleList() {
    const cur = currentCycle();
    const list = [cur];
    let s = cur;
    const dates = state.records.map(r => r.date).sort();
    const earliest = dates.length ? cycleStartFor(dates[0]) : cur;
    // 默认保留近 12 期；有更早流水时继续向前，保证旧账仍能查看、统计和结转
    for (let i = 0; i < 1200 && (i < 11 || s > earliest); i++) {
      const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() - 1);
      s = cycleStartFor(fmtDate(d));
      if (!list.includes(s)) list.push(s); else break;
    }
    // 已删除的周期从列表隐藏；若之后又在该周期记了新流水，则自动重新显示
    const hidden = new Set(Array.isArray(state.hiddenCycles) ? state.hiddenCycles : []);
    return list.filter(cs => cs === cur || !hidden.has(cs) || cycleRecords(cs).length > 0);
  }
  // 删除一个历史周期的全部流水，并隐藏这个周期；返回删除摘要供弹窗/提示使用
  function deleteCycleData(cs) {
    if (!cs || cs === currentCycle()) return null;
    const end = nextResetAfter(cs);
    const inCycle = d => typeof d === 'string' && d >= cs && d < end;
    const removed = state.records.filter(r => inCycle(r.date));
    const ids = new Set(removed.map(r => r.id));
    state.records = state.records.filter(r => !ids.has(r.id));
    if (!Array.isArray(state.hiddenCycles)) state.hiddenCycles = [];
    if (!state.hiddenCycles.includes(cs)) state.hiddenCycles.push(cs);
    // 周期内的储蓄罐手动存取一并撤销；自动结转（settle）仍由 settlePiggy 按剩余流水重建
    let removedManual = 0;
    if (state.piggy && Array.isArray(state.piggy.logs)) {
      state.piggy.logs = state.piggy.logs.filter(x => {
        if (!x || !['in', 'external', 'out'].includes(x.type)) return true;
        const at = new Date(Number(x.at));
        if (!Number.isFinite(at.getTime()) || !inCycle(fmtDate(at))) return true;
        removedManual++;
        return false;
      });
    }
    if (state.settings && state.settings.ledgerWarned) {
      for (const k of Object.keys(state.settings.ledgerWarned)) if (k.endsWith('@' + cs)) delete state.settings.ledgerWarned[k];
    }
    if (state.lastAction && state.lastAction.type === 'add' && Array.isArray(state.lastAction.recordIds)) {
      const rest = state.lastAction.recordIds.filter(id => !ids.has(id));
      state.lastAction = rest.length ? { type: 'add', recordIds: rest } : null;
    }
    settlePiggy();
    save();
    return { records: removed.length, manualLogs: removedManual, income: sum(removed, 'income'), expense: sum(removed, 'expense') };
  }
