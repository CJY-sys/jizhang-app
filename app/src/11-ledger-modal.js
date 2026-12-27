  // ---------- 子账本弹层 ----------
  function openLedgerModal(presetCat, ledgerId) {
    const l = ledgerId ? state.ledgers.find(x => x.id === ledgerId) : null;
    const usedCats = state.ledgers.filter(x => x.id !== ledgerId).map(x => x.categoryId);
    const cats = CATEGORIES.filter(c => !c.system);
    let curCat = l?.categoryId || presetCat || null;
    let kwShown = catWords(curCat).join(',');
    const html = `<div class="modal-mask"><div class="modal">
      <h2>${l ? '子账本设置' : '添加子账本'}</h2>
      <div class="form-row"><label>选择大类（每类最多一个子账本）</label><div class="cat-pick" id="l-cats">
        ${cats.map(c => `<button class="quick-cat ${curCat === c.id ? 'sel' : ''}" data-cat="${esc(c.id)}" ${usedCats.includes(c.id) ? 'disabled style="opacity:.3"' : ''}>${catIconSvg(c, 36)}<span>${esc(c.name)}</span></button>`).join('')}</div></div>
      <div class="form-row"><label>每期额度（元，0 表示不限额度只统计）</label><input id="l-budget" type="number" inputmode="decimal" min="0" step="1" placeholder="如 1500" value="${l ? l.budget : ''}"></div>
      <div class="form-row"><label>自定义识别词（逗号分隔，命中后归到这个大类，优先于内置词库）</label><input id="l-kw" type="text" placeholder="如：拼好饭,公司食堂" value="${esc(kwShown)}"></div>
      <div class="modal-btns">
        ${l ? '<button class="btn-danger" id="l-del">删除账本</button>' : '<button class="btn-ghost" id="l-cancel">取消</button>'}
        <button class="btn-primary" id="l-save">保存</button></div>
      <div style="font-size:12px;color:var(--text2);margin-top:12px">识别词和「分类管理」里这个大类的语料库是同一份。删除账本不会删除流水，已记的账改为只扣总账。</div>
    </div></div>`;
    openModal(html);
    $$('#l-cats .quick-cat').forEach(b => {
      if (b.disabled) return;
      b.onclick = () => {
        curCat = b.dataset.cat;
        $$('#l-cats .quick-cat').forEach(x => x.classList.toggle('sel', x === b));
        // 输入框没动过才换成新大类的词，免得白填
        if ($('#l-kw').value === kwShown) { kwShown = catWords(curCat).join(','); $('#l-kw').value = kwShown; }
      };
    });
    $('#l-save').onclick = () => {
      if (!curCat) { toast('先选一个大类'); return; }
      const rawBudget = parseFloat($('#l-budget').value);
      const budget = Number.isFinite(rawBudget) ? roundMoney(Math.max(0, rawBudget)) : 0;
      if (l) {
        if (curCat !== l.categoryId && state.ledgers.some(x => x.id !== l.id && x.categoryId === curCat)) { toast('该大类已经有一个子账本了'); return; }
        l.categoryId = curCat; // 编辑时允许换大类：真正保存选择，并把新旧分类的流水重新归集
        l.budget = budget;
      } else state.ledgers.push({ id: uid(), categoryId: curCat, budget, keywords: [] });
      // 识别词存进大类语料库，识别时优先于内置词库
      setCatWords(curCat, $('#l-kw').value);
      // 重新归集历史流水：旧分类的记录解除挂靠，新分类的记录全部归到该账本
      const target = ledgerOf(curCat);
      for (const r of state.records) {
        if (r.type !== 'expense' || isTransfer(r) || !target) continue;
        if (r.ledgerId === target.id && r.categoryId !== curCat) r.ledgerId = null;
        if (r.categoryId === curCat) r.ledgerId = target.id;
      }
      // 额度/分类变了，本账本的预警档位清零，下一次记账重新按新额度提醒
      if (target && state.settings.ledgerWarned) for (const k of Object.keys(state.settings.ledgerWarned)) if (k.startsWith(target.id + '@')) delete state.settings.ledgerWarned[k];
      save(); closeModal(); renderLedger(); toast('已保存');
    };
    if (l) $('#l-del').onclick = () => {
      state.ledgers = state.ledgers.filter(x => x.id !== l.id);
      for (const r of state.records) if (r.ledgerId === l.id) r.ledgerId = null;
      if (state.settings.ledgerWarned) for (const k of Object.keys(state.settings.ledgerWarned)) if (k.startsWith(l.id + '@')) delete state.settings.ledgerWarned[k];
      save(); closeModal(); renderLedger(); toast('已删除子账本，流水保留并只扣总账');
    };
    else $('#l-cancel').onclick = closeModal;
  }
