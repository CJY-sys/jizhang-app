  // ---------- 分类管理：大类、语料库、图标 ----------
  function renderCats() {
    const used = {};
    for (const r of state.records) if (r.type === 'expense') used[r.categoryId] = (used[r.categoryId] || 0) + 1;
    $('#cats-scroll').innerHTML = `
      <div class="cat-top">
        <button class="mini-btn" id="cm-new">+ 新建大类</button>
        <button class="mini-btn ghost" id="cm-presets">候选大类</button>
      </div>
      <div class="set-group"><h3>全部大类（${CATEGORIES.length}）</h3>
        ${CATEGORIES.map(c => {
          const desc = c.system ? '系统兜底：删除大类后的流水归到这里' : `内置 ${catBuiltinWords(c.id).length} 词 · 自加 ${catWords(c.id).length} · 流水 ${used[c.id] || 0}`;
          return `<div class="cat-row">${catIconSvg(c, 40)}
            <div class="cr-info"><div class="cr-name">${esc(c.name)}</div><div class="cr-desc">${desc}</div></div>
            <div class="cr-btns">${c.system ? '' : `<button class="mini-btn" data-words="${esc(c.id)}">语料</button>${c.custom ? `<button class="mini-btn" data-edit="${esc(c.id)}">编辑</button>` : ''}`}</div></div>`;
        }).join('')}
      </div>
      <div style="text-align:center;color:var(--text2);font-size:12px;padding:10px 0 20px">候选大类自带内置语料 · 自加的词优先于内置词库 · 内置大类不能删除</div>`;
    $('#cm-new').onclick = () => openCatEditModal(null);
    $('#cm-presets').onclick = openPresetModal;
    $$('#cats-scroll [data-words]').forEach(b => b.onclick = () => openCatWordsModal(b.dataset.words));
    $$('#cats-scroll [data-edit]').forEach(b => b.onclick = () => openCatEditModal(b.dataset.edit));
  }

  // 语料库弹层：上面是大类自带的内置语料（只读、已生效），下面是用户补充的说法
  function openCatWordsModal(catId) {
    const c = catOf(catId);
    const builtinList = [...new Set(catBuiltinWords(catId))];
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>「${esc(c.name)}」语料库</h2>
      <div class="cm-note">内置语料 <b>${builtinList.length}</b> 个词，添加大类后已经自动生效；下面只需要补充你习惯的不同说法。</div>
      <details class="cm-builtin" id="cw-builtin"><summary>内置语料 ${builtinList.length} 词（已生效，无需添加）</summary>
        <div class="kw-box">${builtinList.map(w => `<span class="kw-tag builtin">${esc(w)}</span>`).join('') || '<span class="cm-empty">没有内置语料</span>'}</div>
      </details>
      <div class="cm-sub"><span>自加语料 <b id="cw-count">0</b> 词</span></div>
      <div class="kw-box" id="cw-list"></div>
      <div class="form-row cm-add"><input id="cw-input" type="text" placeholder="输入词，空格或逗号隔开可加多个" autocomplete="off"><button class="mini-btn" id="cw-add">添加</button></div>
      <div class="modal-btns"><button class="btn-primary" id="cw-done">完成</button></div>
    </div></div>`);
    const draw = () => {
      const list = catWords(catId);
      $('#cw-list').innerHTML = list.length ? list.map(w => `<span class="kw-tag">${esc(w)}<b data-del="${esc(w)}">×</b></span>`).join('') : '<span class="cm-empty">还没有自加词，在下面输入添加</span>';
      $('#cw-count').textContent = list.length;
    };
    const add = raw => {
      if (!addCatWords(catId, raw)) toast('没有可添加的词（重复、内置已有、超过 12 个字或只有数字）');
      $('#cw-input').value = ''; draw();
    };
    $('#cw-add').onclick = () => add($('#cw-input').value);
    $('#cw-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add($('#cw-input').value); } });
    $('#cw-list').onclick = e => { const w = e.target.dataset && e.target.dataset.del; if (w) { removeCatWord(catId, w); draw(); } };
    $('#cw-done').onclick = () => { closeModal(); renderCats(); };
    draw();
  }

  // 候选大类库：点一下添加，添加后直接打开语料库
  function openPresetModal() {
    const names = new Set(CATEGORIES.map(c => c.name));
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>候选大类</h2>
      <div class="cm-note">点一下添加；每个候选自带内置语料，添加后立即生效，之后可以补充自己的说法。</div>
      <div class="preset-grid" id="cm-preset-grid">
        ${PRESET_CATEGORIES.map(p => {
          const done = names.has(p.name);
          return `<button class="preset-item${done ? ' done' : ''}" data-key="${p.key}" ${done ? 'disabled' : ''}>${iconImg(p.icon, 48)}<span>${p.name}</span><em>${done ? '已添加' : `添加 · ${p.words.length} 词`}</em></button>`;
        }).join('')}
      </div>
      <div class="modal-btns"><button class="btn-ghost" id="cm-preset-close">关闭</button></div>
    </div></div>`);
    $$('#cm-preset-grid .preset-item').forEach(b => b.onclick = () => addPresetCat(b.dataset.key));
    $('#cm-preset-close').onclick = closeModal;
  }
  function addPresetCat(key) {
    const p = PRESET_CATEGORIES.find(x => x.key === key);
    if (!p) return;
    if (CATEGORIES.some(c => c.name === p.name)) { toast(`「${p.name}」已经添加过了`); return; }
    const cat = { id: uid(), name: p.name, icon: p.icon, color: p.color, preset: p.key };
    state.customCats.push(cat);
    rebuildCategories(state.customCats); save();
    renderCats();
    toast(`已添加「${p.name}」`);
    openCatWordsModal(cat.id);
  }

  // 新建 / 编辑自建大类：名称、图标、颜色
  function openCatEditModal(catId) {
    const c = catId ? CATEGORY_MAP[catId] : null;
    const isEdit = !!(c && c.custom);
    let icon = c ? c.icon : 'text';
    let color = c ? c.color : CAT_COLORS[Math.floor(Math.random() * CAT_COLORS.length)];
    const iconIds = ['text'].concat(Object.keys(ICONS).filter(k => !['income', 'wallet', 'more', 'piggy'].includes(k)), CAT_ICON_IMAGES.filter(k => k !== 'dots'));
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>${isEdit ? '编辑大类' : '新建大类'}</h2>
      <div class="form-row"><label>名称（建议两个字，不能和已有大类重名）</label><input id="ce-name" type="text" maxlength="6" placeholder="如：宠物" value="${esc(c ? c.name : '')}"></div>
      <div class="form-row"><label>图标</label><div class="icon-pick" id="ce-icons">
        ${iconIds.map(id => id === 'text' ? '<button data-icon="text" title="用名称首字"></button>' : `<button data-icon="${id}">${ICONS[id] ? iconSvg(id, 34) : iconImg(id, 34)}</button>`).join('')}
      </div></div>
      <div class="form-row"><label>颜色（统计页环形图用）</label><div class="color-pick" id="ce-colors">
        ${CAT_COLORS.map(x => `<button data-color="${x}" style="background:${x}" aria-label="${x}"></button>`).join('')}
      </div></div>
      <div class="modal-btns">
        ${isEdit ? '<button class="btn-danger" id="ce-del">删除</button>' : '<button class="btn-ghost" id="ce-cancel">取消</button>'}
        <button class="btn-primary" id="ce-save">保存</button></div>
    </div></div>`);
    const sync = () => {
      $$('#ce-icons button').forEach(b => b.classList.toggle('sel', b.dataset.icon === icon));
      $$('#ce-colors button').forEach(b => b.classList.toggle('sel', b.dataset.color === color));
      $('#ce-icons button[data-icon="text"]').innerHTML = iconText([...($('#ce-name').value.trim() || '字')][0], color, 34);
    };
    $$('#ce-icons button').forEach(b => b.onclick = () => { icon = b.dataset.icon; sync(); });
    $$('#ce-colors button').forEach(b => b.onclick = () => { color = b.dataset.color; sync(); });
    $('#ce-name').oninput = sync;
    sync();
    $('#ce-save').onclick = () => {
      const name = $('#ce-name').value.trim();
      if (!name) { toast('先填名称'); return; }
      if ([...name].length > 6) { toast('名称最多 6 个字'); return; }
      if (/[<>&"']/.test(name)) { toast('名称不能包含 < > & 或引号'); return; }
      if (CATEGORIES.some(x => x.name === name && x.id !== catId)) { toast(`已经有「${name}」这个大类了`); return; }
      if (isEdit) Object.assign(state.customCats.find(x => x.id === catId), { name, icon, color });
      else state.customCats.push({ id: uid(), name, icon, color, preset: null });
      rebuildCategories(state.customCats); save(); closeModal(); renderCats(); toast('已保存');
    };
    if (isEdit) $('#ce-del').onclick = () => openCatDeleteModal(catId);
    else $('#ce-cancel').onclick = closeModal;
  }

  // 删除确认弹层：流水不删，整体归到「未分类」
  function openCatDeleteModal(catId) {
    const c = catOf(catId);
    const n = state.records.filter(r => r.type === 'expense' && r.categoryId === catId).length;
    const words = catWords(catId).length;
    const ledger = ledgerOf(catId);
    openModal(`<div class="modal-mask"><div class="modal">
      <h2>删除「${esc(c.name)}」？</h2>
      <div class="cm-note">
        该分类下的 <b>${n}</b> 条流水会归到「未分类」，不会被删除。<br>
        语料库里的 <b>${words}</b> 个词${ledger ? `和它的子账本（额度 ${money(ledger.budget || 0)} 元）` : ''}会一起删除。
      </div>
      <div class="modal-btns"><button class="btn-ghost" id="cd-cancel">取消</button><button class="btn-danger" id="cd-ok">确认删除</button></div>
    </div></div>`);
    $('#cd-cancel').onclick = () => openCatEditModal(catId);
    $('#cd-ok').onclick = () => {
      for (const r of state.records) if (r.categoryId === catId) { r.categoryId = UNCATEGORIZED.id; r.ledgerId = null; }
      state.ledgers = state.ledgers.filter(l => l.categoryId !== catId);
      delete state.catKeywords[catId];
      delete state.learned[catId];
      state.customCats = state.customCats.filter(x => x.id !== catId);
      rebuildCategories(state.customCats); save(); closeModal(); renderCats();
      toast(`已删除「${c.name}」，${n} 条流水归到未分类`);
    };
  }
