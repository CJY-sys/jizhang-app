  // ---------- 记一笔弹层 ----------
  function refreshAfterRecordChange() {
    renderLedger();
    if (typeof refreshQuickPresets === 'function') refreshQuickPresets();
    if (ui.view === 'chat') renderChat();
    else if (ui.view === 'stats') renderStats();
    else if (ui.view === 'piggy') renderPiggy();
  }
  // 转账流水由储蓄罐操作生成，必须和 piggy.logs/total 同步，禁止在流水页直接改删/复制
  function openTransferNotice(record) {
    openModal(`<div class="modal-mask"><div class="modal"><h2>储蓄罐转账</h2>
      <div class="cm-note">这笔是储蓄罐的「${esc(record.note || '转账')}」流水，和储蓄罐余额绑定，不能在流水里直接修改、删除或复制。</div>
      <div class="form-row"><label>金额</label><div class="cm-note">${money(record.amount)} 元 · ${esc(record.date || '')}</div></div>
      <div class="modal-btns"><button class="btn-primary" id="tr-close">知道了</button></div></div></div>`);
    $('#tr-close').onclick = closeModal;
  }
  function openRecordModal(record, type, categoryId) {
    const isEdit = !!record;
    if (isEdit && isTransfer(record)) { openTransferNotice(record); return; }
    type = record?.type || type || 'expense';
    categoryId = CATEGORY_MAP[record?.categoryId] ? record.categoryId : (CATEGORY_MAP[categoryId] ? categoryId : 'dining');
    const html = `<div class="modal-mask"><div class="modal">
      <h2>${isEdit ? '编辑记录' : '记一笔'}</h2>
      <div class="form-row"><div class="seg" id="m-seg">
        <button data-t="expense" class="${type === 'expense' ? 'sel' : ''}">支出</button>
        <button data-t="income" class="${type === 'income' ? 'sel' : ''}">收入</button></div></div>
      <div class="form-row"><label>金额</label><input id="m-amount" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${record ? record.amount : ''}"></div>
      <div class="form-row" id="m-cat-row"><label>大类</label><div class="cat-pick" id="m-cats">
        ${CATEGORIES.map(c => `<button class="quick-cat ${categoryId === c.id ? 'sel' : ''}" data-cat="${esc(c.id)}">${catIconSvg(c, 36)}<span>${esc(c.name)}</span></button>`).join('')}</div></div>
      <div class="form-row" id="m-incat-row"><label>收入分类</label><select id="m-incat">
        ${INCOME_CAT_NAMES.map(n => `<option value="${n}" ${(record?.incomeCat || '其他') === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="form-row"><label>日期</label><input id="m-date" type="date" value="${record?.date || todayStr()}"></div>
      <div class="form-row"><label>备注</label><input id="m-note" type="text" maxlength="${MAX_NOTE_CHARS}" placeholder="选填" value="${esc(record?.note || '')}"></div>
      <div class="modal-btns">
        ${isEdit ? '<button class="btn-danger" id="m-del">删除</button>' : '<button class="btn-ghost" id="m-cancel">取消</button>'}
        ${isEdit ? '<button class="btn-ghost" id="m-dup">再记一笔</button>' : ''}
        <button class="btn-primary" id="m-save">${isEdit ? '保存' : '记上'}</button></div>
    </div></div>`;
    openModal(html);
    let curType = type, curCat = categoryId;
    const syncCat = () => {
      $('#m-cat-row').style.display = curType === 'income' ? 'none' : '';
      $('#m-incat-row').style.display = curType === 'income' ? '' : 'none';
      $$('#m-seg button').forEach(b => b.classList.toggle('sel', b.dataset.t === curType));
    };
    $$('#m-seg button').forEach(b => b.onclick = () => { curType = b.dataset.t; syncCat(); });
    $$('#m-cats .quick-cat').forEach(b => b.onclick = () => { curCat = b.dataset.cat; $$('#m-cats .quick-cat').forEach(x => x.classList.toggle('sel', x === b)); });
    syncCat();
    $('#m-save').onclick = () => {
      const raw = parseFloat($('#m-amount').value);
      const amount = roundMoney(raw);
      if (!Number.isFinite(raw) || !Number.isFinite(amount) || !(amount > 0)) { toast('请输入正确金额'); return; }
      const date = Parser.isValidDate($('#m-date').value) ? $('#m-date').value : todayStr();
      const data = { type: curType, amount, categoryId: curType === 'income' ? null : curCat, date, note: clipNote($('#m-note').value.trim()), incomeCat: curType === 'income' ? $('#m-incat').value : null };
      if (isEdit) {
        Object.assign(record, data, { ledgerId: curType === 'expense' ? ledgerOf(curCat)?.id || null : null });
        if (record.type === 'income') delete record.transfer;
        save(); settlePiggy(); closeModal(); refreshAfterRecordChange(); toast('已保存');
      } else {
        const ids = addRecords([data]);
        state.lastAction = { type: 'add', recordIds: ids }; save();
        settlePiggy(); closeModal(); refreshAfterRecordChange();
        toast('已记一笔', () => { state.records = state.records.filter(r => !ids.includes(r.id)); save(); settlePiggy(); refreshAfterRecordChange(); });
      }
    };
    if (isEdit) $('#m-del').onclick = () => {
      const backup = { ...record };
      state.records = state.records.filter(r => r.id !== record.id);
      save(); settlePiggy(); closeModal(); refreshAfterRecordChange();
      toast('已删除', () => { state.records.push(backup); save(); settlePiggy(); refreshAfterRecordChange(); });
    };
    if (isEdit) $('#m-dup').onclick = () => {
      // 再记一笔同款：分类、金额、备注不变，日期为今天
      const data = { type: record.type, amount: record.amount, categoryId: record.categoryId, incomeCat: record.incomeCat || null, note: record.note, date: todayStr() };
      const ids = addRecords([data]);
      state.lastAction = { type: 'add', recordIds: ids }; save();
      settlePiggy(); closeModal(); refreshAfterRecordChange();
      if (ui.view === 'chat') replyRecords(ids);
      else toast('已记同款一笔', () => { state.records = state.records.filter(r => !ids.includes(r.id)); save(); settlePiggy(); refreshAfterRecordChange(); });
    };
    else $('#m-cancel').onclick = closeModal;
  }
