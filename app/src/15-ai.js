  // ---------- AI ----------
  function aiEndpoint(baseUrl) {
    let u = (baseUrl || '').trim().replace(/\/+$/, '');
    if (/\/chat\/completions$/.test(u)) return u;
    if (!/\/v\d+[a-z0-9-]*$/i.test(u)) u += '/v1';
    return u + '/chat/completions';
  }
  function aiErrText(e) {
    if (e.name === 'AbortError') return '请求超时';
    if (e.httpStatus === 401 || e.httpStatus === 403) return 'Key 无效或无权限';
    if (e.httpStatus) return 'HTTP ' + e.httpStatus;
    if (e.message === 'empty') return '未返回有效内容';
    if (e instanceof SyntaxError) return 'AI 返回格式异常';
    return '网络错误';
  }
  function aiUserContent(text, images) {
    if (!images || !images.length) return text;
    return [{ type: 'text', text }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))];
  }
  async function aiParse(text, images) {
    const ai = state.settings.ai;
    // 用户词提示：语料库优先，其次是选类时自动记住的词
    const customWords = {};
    for (const [cid, words] of Object.entries(state.learned || {})) if (CATEGORY_MAP[cid] && !CATEGORY_MAP[cid].system) customWords[cid] = [...(words || [])];
    for (const [cid, words] of Object.entries(state.catKeywords || {})) if (CATEGORY_MAP[cid] && words && words.length) customWords[cid] = [...new Set([...(customWords[cid] || []), ...words])];
    const learnedText = Object.entries(customWords).map(([cid, words]) => `${CATEGORY_MAP[cid].name}:${words.join('、')}`).join('\n');
    const sys = `你是记账解析器。今天日期${todayStr()}。把用户的话解析成 JSON：{"items":[{"type":"expense或income","amount":数字,"category":"${CATEGORIES.map(c => c.name).join('|')}之一(收入为null)","date":"YYYY-MM-DD(默认今天,昨天前天等相对今天)","note":"简短备注"}]}。一次多笔就返回多个 item。无法解析返回{"items":[]}。只输出 JSON。` +
      (learnedText ? `\n用户自定义分类词（命中优先归入对应大类）：\n${learnedText}` : '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const resp = await fetch(aiEndpoint(ai.baseUrl), {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ai.apiKey },
        body: JSON.stringify({ model: ai.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: aiUserContent(text, images) }], temperature: 0 })
      });
      if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
      const data = await resp.json();
      const content = data.choices?.[0]?.message?.content || '';
      const json = JSON.parse(content.replace(/```json|```/g, '').trim());
      const items = (json.items || []).filter(i => i && Number.isFinite(Number(i.amount)) && Number(i.amount) > 0).map(i => ({
        type: i.type === 'income' ? 'income' : 'expense',
        amount: Math.round(Number(i.amount) * 100) / 100,
        // 类别非法时回退本地匹配（含用户学习词），日期非法时用本地日期解析
        categoryId: i.type === 'income' ? null : (CATEGORIES.find(c => c.name === i.category)?.id || Parser.matchCategory((i.note || '') + ' ' + text, state.learned, state.catKeywords).catId || null),
        candidates: [], date: Parser.isValidDate(i.date) ? i.date : Parser.parseDate(text), note: String(i.note ?? '')
      }));
      if (!items.length) throw new Error('empty');
      return { kind: 'records', items };
    } finally { clearTimeout(timer); }
  }
  function isAiConversation(text) {
    return /总结|汇总|分析|建议|回顾|报告|趋势|花在哪|花了多少|消费情况|结余|预算|省钱|怎么|如何|为什么|推荐|评价|计划|你好|在吗|谢谢|聊聊/.test(text);
  }
  function aiBillContext() {
    const cs = currentCycle();
    const recs = cycleRecords(cs);
    const year = todayStr().slice(0, 4);
    const yearRecs = state.records.filter(r => r.date.startsWith(year + '-'));
    const catTotals = CATEGORIES.map(c => {
      const list = recs.filter(r => r.type === 'expense' && r.categoryId === c.id);
      const amount = list.reduce((n, r) => n + r.amount, 0);
      return amount ? `${c.name}:${money(amount)}元/${list.length}笔` : '';
    }).filter(Boolean).join('；') || '暂无支出';
    const recent = [...state.records].slice(-150).reverse().map(r => {
      const cat = r.type === 'income' ? (r.incomeCat || '收入') : catName(r.categoryId);
      return `${r.date}|${r.type === 'income' ? '收入' : '支出'}|${cat}|${money(r.amount)}元|${r.note || '无备注'}`;
    }).join('\n') || '暂无流水';
    const ledgers = state.ledgers.map(l => {
      const used = ledgerSpent(l, cs);
      return `${l.name || catName(l.categoryId)}:额度${money(l.budget || 0)}元,已用${money(used)}元`;
    }).join('；') || '未设置';
    return `今天：${todayStr()}\n本期：${cycleLabel(cs)}\n本期期初余额：${money(cycleBase(cs))}元（期初余额只计入最早一期）\n本期支出：${money(sum(recs, 'expense'))}元\n本期收入：${money(sum(recs, 'income'))}元\n本期结余：${money(cycleBalance(cs))}元\n本年支出：${money(sum(yearRecs, 'expense'))}元\n本年收入：${money(sum(yearRecs, 'income'))}元\n本期分类：${catTotals}\n子账本：${ledgers}\n最近流水（最多150条）：\n${recent}`;
  }
  async function aiAnswer(text, images) {
    const ai = state.settings.ai;
    const sys = '你是记账 App 里的 AI 助手，回答风格和兴趣偏向账单，包括记账、收支总结、消费分析和预算建议。用户可以聊任何话题，请按用户的需求自由回答，不限制回答的主题、长度、结构或形式。以下本地账单数据仅供需要时参考：\n' + aiBillContext();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const resp = await fetch(aiEndpoint(ai.baseUrl), {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + ai.apiKey },
        body: JSON.stringify({ model: ai.model, messages: [{ role: 'system', content: sys }, { role: 'user', content: aiUserContent(text, images) }], temperature: 0.4 })
      });
      if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
      const data = await resp.json();
      const content = (data.choices?.[0]?.message?.content || '').trim();
      if (!content) throw new Error('empty');
      return content;
    } finally { clearTimeout(timer); }
  }
  async function fetchAiModels() {
    const ai = state.settings.ai;
    if (!ai.baseUrl || !ai.apiKey) { toast('先填接口地址和 API Key'); return []; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const endpoint = aiEndpoint(ai.baseUrl).replace(/\/chat\/completions$/, '/models');
      const seen = new Set(), all = [];
      let cursor = null, pages = 0;
      // 有些平台/中转的模型列表是分页的（has_more + last_id/after），只请求一次会少一截
      while (pages < 50) {
        const u = new URL(endpoint);
        u.searchParams.set('limit', '1000');
        if (cursor) { u.searchParams.set('after', cursor); u.searchParams.set('after_id', cursor); }
        const resp = await fetch(u.toString(), { method: 'GET', signal: ctrl.signal, headers: { 'Authorization': 'Bearer ' + ai.apiKey } });
        if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
        const data = await resp.json();
        const list = Array.isArray(data) ? data : (data.data || data.models || []);
        const page = list.map(m => typeof m === 'string' ? m : (m.id || m.name)).filter(Boolean);
        for (const name of page) if (!seen.has(name)) { seen.add(name); all.push(name); }
        const next = !Array.isArray(data) && data ? (data.last_id || data.lastId || data.next_after || (typeof data.next === 'string' ? data.next : null)) : null;
        const more = !Array.isArray(data) && data && (data.has_more === true || data.hasMore === true || (next && page.length >= 100));
        pages++;
        if (!more || !next || next === cursor || !page.length) break;
        cursor = String(next);
      }
      return all.sort((a, b) => a.localeCompare(b));
    } finally { clearTimeout(timer); }
  }
  async function testAi() {
    const ai = state.settings.ai;
    if (!ai.baseUrl || !ai.apiKey || !ai.model) { toast('先把地址、Key、模型名填好'); return; }
    toast('测试中…');
    try {
      const r = await aiParse('午饭 15 元');
      toast(r.items?.length ? '连接成功，AI 识别正常' : '连接成功');
    } catch (e) {
      if (e.message === 'empty') { toast('已连接，但没返回有效解析，请检查模型名'); return; }
      toast('连接失败：' + aiErrText(e));
    }
  }
