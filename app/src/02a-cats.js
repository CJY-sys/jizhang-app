  // ---------- 大类：名称、图标、语料库 ----------
  function catOf(id) { return CATEGORY_MAP[id] || UNCATEGORIZED; }
  function catName(id) { return catOf(id).name; }
  // 分类图标三种：内置 SVG、生成图、首字色块
  function catIconSvg(cat, size) {
    const c = typeof cat === 'string' ? catOf(cat) : (cat || UNCATEGORIZED);
    if (c.icon === 'text') return iconText([...c.name][0] || '?', c.color, size);
    if (ICONS[c.icon]) return iconSvg(c.icon, size);
    if (CAT_ICON_IMAGES.includes(c.icon)) return iconImg(c.icon, size);
    return iconSvg('more', size);
  }
  function catWords(id) { return state.catKeywords[id] || []; }
  // 大类自带的内置语料：内置大类的 keywords / 候选大类添加后带的 presetKeywords
  function catBuiltinWords(id) { return catOf(id).presetKeywords || catOf(id).keywords || []; }
  // 解析一行输入里的多个词：空格、逗号、顿号都能隔开；太长或只有数字标点的不要
  function parseWords(raw, exclude) {
    const out = [];
    for (const s of String(raw || '').split(/[,，、;；\s]+/)) {
      const w = s.trim();
      if (!w || w.length > 12 || !/[\u4e00-\u9fa5a-zA-Z]/.test(w) || w === exclude || out.includes(w)) continue;
      out.push(w);
    }
    return out;
  }
  // 往语料库里加词，返回加了几个
  function addCatWords(id, raw) {
    if (!CATEGORY_MAP[id] || CATEGORY_MAP[id].system) return 0;
    const list = state.catKeywords[id] || (state.catKeywords[id] = []);
    const builtin = catBuiltinWords(id);
    let n = 0;
    for (const w of parseWords(raw, CATEGORY_MAP[id].name)) {
      if (list.includes(w) || builtin.includes(w) || list.length >= 300) continue;
      list.push(w); n++;
    }
    if (n) save();
    return n;
  }
  function removeCatWord(id, word) {
    const list = state.catKeywords[id];
    const i = list ? list.indexOf(word) : -1;
    if (i >= 0) { list.splice(i, 1); save(); }
  }
  // 整栏替换（子账本弹层里那个输入框用）
  function setCatWords(id, raw) {
    if (!CATEGORY_MAP[id] || CATEGORY_MAP[id].system) return;
    const builtin = catBuiltinWords(id);
    state.catKeywords[id] = parseWords(raw, CATEGORY_MAP[id].name).filter(w => !builtin.includes(w)).slice(0, 300);
    save();
  }
