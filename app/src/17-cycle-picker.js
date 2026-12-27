  // ---------- 周期切换 / 删除历史周期 ----------
  function pickCycle() {
    let editing = false;
    const html = `<div class="modal-mask"><div class="modal cycle-modal">
      <div class="cycle-modal-head"><h2>选择周期</h2><button class="mini-btn cycle-edit-btn" id="cycle-edit-btn" type="button">编辑</button></div>
      <div id="cycle-list"></div>
      <div class="modal-btns"><button class="btn-ghost" id="c-close">关闭</button></div></div></div>`;
    openModal(html);

    const drawList = () => {
      const list = cycleList();
      const cur = currentCycle();
      const editBtn = $('#cycle-edit-btn');
      editBtn.textContent = editing ? '完成' : '编辑';
      editBtn.setAttribute('aria-pressed', editing ? 'true' : 'false');
      editBtn.setAttribute('aria-label', editing ? '完成编辑周期' : '编辑周期');
      $('#cycle-list').innerHTML = list.map(cs => {
        const current = cs === cur;
        const action = editing
          ? (current ? '<span class="mini-btn cycle-current-tag">当前</span>'
            : `<button class="cycle-del" data-del-cycle="${cs}" type="button" aria-label="删除周期 ${cycleLabel(cs)}" title="删除这个周期">×</button>`)
          : `<button class="mini-btn" data-cycle="${cs}" type="button">${activeCycle() === cs ? '当前' : '查看'}</button>`;
        return `<div class="set-row cycle-row${current ? ' is-current' : ''}" data-cycle-row="${cs}"><span>${current ? '本期' : '历史'} · ${cycleLabel(cs)}</span>${action}</div>`;
      }).join('');
      $$('#cycle-list [data-cycle]').forEach(b => b.onclick = () => { ui.cycleStart = b.dataset.cycle; closeModal(); renderLedger(); });
      $$('#cycle-list [data-del-cycle]').forEach(b => b.onclick = () => askDeleteCycle(b.dataset.delCycle));
    };

    const askDeleteCycle = (cs) => {
      if (cs === currentCycle()) return;
      const recs = cycleRecords(cs);
      const income = sum(recs, 'income'), expense = sum(recs, 'expense');
      const manual = state.piggy && Array.isArray(state.piggy.logs)
        ? state.piggy.logs.filter(x => x && ['in', 'external', 'out'].includes(x.type) && Number.isFinite(new Date(Number(x.at)).getTime()) && cycleStartFor(fmtDate(new Date(Number(x.at)))) === cs)
        : [];
      let detail = recs.length
        ? `将删除这个周期的 ${recs.length} 笔流水（收入 ${money(income)} 元，支出 ${money(expense)} 元）。`
        : '这个周期没有流水，将从周期列表中移除。';
      if (manual.length) detail += `\n周期内 ${manual.length} 笔储蓄罐手动存取记录也会一并撤销。`;
      if (!confirm(`删除 ${cycleLabel(cs)} 这个周期？\n\n${detail}\n储蓄罐会按剩余流水重新对账，删除后无法恢复。`)) return;
      const result = deleteCycleData(cs);
      if (!result) { toast('当前周期不能删除'); return; }
      if (ui.cycleStart === cs) { ui.cycleStart = null; ui.flowSearch = ''; }
      ui.statsCycleIdx = 0;
      save();
      renderLedger();
      drawList();
      toast(`已删除 ${cycleLabel(cs)} 周期`);
    };

    $('#cycle-edit-btn').onclick = () => { editing = !editing; drawList(); };
    $('#c-close').onclick = closeModal;
    drawList();
  }
