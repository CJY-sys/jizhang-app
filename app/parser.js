// 本地识别引擎：离线把一句话解析成记账意图，AI 不可用时完全够用
(function () {
  const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const CN_UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

  function cn2num(s) {
    if (!s) return NaN;
    if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    let total = 0, section = 0, num = 0;
    for (const ch of s) {
      if (ch in CN_DIGITS) { num = CN_DIGITS[ch]; }
      else if (ch in CN_UNITS) {
        const unit = CN_UNITS[ch];
        if (unit === 10000) { section = (section + num) * unit; total += section; section = 0; num = 0; }
        else { section += (num === 0 ? 1 : num) * unit; num = 0; }
      } else return NaN;
    }
    return total + section + num;
  }

  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function today() { return fmtDate(new Date()); }
  function shiftDay(n) { const d = new Date(); d.setDate(d.getDate() + n); return fmtDate(d); }
  function validYmd(y, m, d) {
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return '';
    if (m < 1 || m > 12 || d < 1 || d > 31) return '';
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  function isValidDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return !!m && validYmd(+m[1], +m[2], +m[3]) === s;
  }

  function parseDate(text) {
    if (/大前天/.test(text)) return shiftDay(-3);
    if (/前天/.test(text)) return shiftDay(-2);
    if (/昨天|昨晚|昨夜/.test(text)) return shiftDay(-1);
    if (/今天|今日|今早|今晚|刚才|刚刚/.test(text)) return today();
    let m = text.match(/(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
    if (m) { const v = validYmd(+m[1], +m[2], +m[3]); if (v) return v; }
    m = text.match(/(\d{1,2})月(\d{1,2})[日号]?/);
    if (m) { const v = validYmd(new Date().getFullYear(), +m[1], +m[2]); if (v) return v; }
    m = text.match(/(?<![\d.])(\d{1,2})[-/](\d{1,2})(?![\d.])/);
    if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) {
      const v = validYmd(new Date().getFullYear(), +m[1], +m[2]); if (v) return v;
    }
    m = text.match(/上周([一二三四五六日天])/);
    if (m) return weekdayDate(m[1], true);
    m = text.match(/(?:这周|本周|周|星期)([一二三四五六日天])/);
    if (m) return weekdayDate(m[1], false);
    return today();
  }
  function weekdayDate(cn, lastWeek) {
    const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
    const target = map[cn];
    const d = new Date();
    let diff = d.getDay() - target;
    if (diff < 0) diff += 7; // 同一天返回今天；上周同一天再整体 +7
    if (lastWeek) diff += 7;
    d.setDate(d.getDate() - diff);
    return fmtDate(d);
  }

  // 提取金额：阿拉伯数字优先，其次中文数字；带“块/元/毛”
  // 中文数字只在句尾/标点前、且不像“一下/一个/统一/第一/万一”这类词时才算金额
  const CN_TAIL = /^(?:\s*$|[，。！？、,.!?]|\s*(?:了|吧|呢|啊|呀|哦|哈|嘛|啦)\s*$)/;
  const CN_CUE = /(?:^|[了共计约花付用给收是块元]|大概|差不多|总共|一共|合计|总计)$/;
  function bareCnAmount(cleaned) {
    const ms = [...cleaned.matchAll(/[零一二两三四五六七八九十百千万]+/g)];
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i];
      if (!CN_TAIL.test(cleaned.slice(m.index + m[0].length))) continue;
      if (m[0] === '万一' || m[0] === '一一') continue;
      // 单字数字很容易是“统一、第一、唯一、一百”里的字，要求前面有金额语境才算
      if (m[0].length === 1 && !CN_CUE.test(cleaned.slice(0, m.index))) continue;
      const v = cn2num(m[0]);
      if (!isNaN(v) && v > 0) return v;
    }
    return NaN;
  }
  // 裸阿拉伯数字：跳过“2024年、3个人、2斤”这类量词/日期，取最后一个像金额的
  const NUM_UNIT = /^\s*(?:年|月|日|号|岁|人|个|位|名|次|天|周|小时|分钟|秒|点|斤|两|克|千克|公斤|公里|千米|kg|km|米|厘米|毫米|件|套|张|页|片|粒|颗|棵|本|册|只|条|盒|瓶|杯|份|碗|袋|箱|包|支|根|把|双|对|副|台|部|辆|间|晚|夜|层|排|座|栋|户|家|口|头|匹|枝|朵|枚|束|场|节|集|章|道|题|门|楼|折|成)/i;
  function bareNumAmount(cleaned) {
    const ms = [...cleaned.matchAll(/(?<![A-Za-z0-9.\-\/])(\d+(?:\.\d{1,2})?)(?![A-Za-z0-9.\-\/])/g)];
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i];
      if (NUM_UNIT.test(cleaned.slice(m.index + m[0].length))) continue;
      return parseFloat(m[1]);
    }
    return NaN;
  }
  function parseAmount(text) {
    text = String(text || '').replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, ''); // 支持 1,200 千分位
    let m = text.match(/(\d+)\s*块\s*(\d{1,2})(?!\d)/);
    if (m) return parseFloat(m[1] + '.' + m[2]);
    m = text.match(/(\d+(?:\.\d{1,2})?)\s*(?:块(?:钱)?|元|rmb|人民币|¥|￥)/i);
    if (m) return parseFloat(m[1]);
    m = text.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
    if (m) return parseFloat(m[1]);
    m = text.match(/([零一二两三四五六七八九十]+)块([一二两三四五六七八九])/);
    if (m) { const v = cn2num(m[1]) + CN_DIGITS[m[2]] / 10; if (!isNaN(v)) return v; }
    m = text.match(/([零一二两三四五六七八九十百千万]+)(?:块(?:钱)?|元)/);
    if (m) { const v = cn2num(m[1]); if (!isNaN(v)) return v; }
    // 裸数字：取不是日期的那部分
    const cleaned = text.replace(/20\d{2}[-/年.]\d{1,2}[-/月.]\d{1,2}/g, '').replace(/\d{1,2}月\d{1,2}[日号]?/g, '');
    const num = bareNumAmount(cleaned);
    if (!isNaN(num)) return num;
    const cn = bareCnAmount(cleaned);
    if (!isNaN(cn)) return cn;
    return NaN;
  }

  function isIncome(text, customIncomeWords) {
    const words = INCOME_KEYWORDS.concat(customIncomeWords || []);
    const hay = String(text || '').toLowerCase();
    return words.some(w => hay.includes(String(w).toLowerCase()));
  }

  // 大类匹配：用户语料库 > 大类名 > 学习词 > 内置词；同分跨类时不算命中，交给用户选
  function matchCategory(text, learned, userWords) {
    let best = null;
    const hay = String(text || '').toLowerCase();
    const hit = w => w && hay.includes(String(w).toLowerCase());
    const consider = (catId, word, bonus) => {
      if (!catId || !CATEGORY_MAP[catId]) return;
      const score = word.length * 10 + (bonus || 0);
      if (!best || score > best.score) best = { catId, word, score };
      else if (score === best.score && best.catId !== catId) {
        if (!best.ties) best.ties = [best.catId];
        if (!best.ties.includes(catId)) best.ties.push(catId);
      }
    };
    // 用户语料库优先级最高：同一个词既在语料库又在内置词库里时，归用户指定的分类
    if (userWords) {
      for (const [catId, words] of Object.entries(userWords)) {
        if (catId === UNCATEGORIZED.id) continue;
        for (const w of words || []) if (hit(w)) consider(catId, w, 100);
      }
    }
    for (const cat of CATEGORIES) {
      if (hit(cat.name)) consider(cat.id, cat.name, 50);
      // 候选大类自带的内置语料：加成高于全局内置词，低于用户语料库和大类名
      if (cat.presetKeywords) for (const w of cat.presetKeywords) if (hit(w)) consider(cat.id, w, 40);
      for (const w of cat.keywords) if (hit(w)) consider(cat.id, w, 0);
    }
    if (learned) {
      for (const [catId, words] of Object.entries(learned)) {
        for (const w of words) if (hit(w)) consider(catId, w, 30);
      }
    }
    if (!best) return { catId: null, candidates: [] };
    if (best.ties && best.ties.length > 1) return { catId: null, candidates: best.ties };
    return { catId: best.catId, candidates: [best.catId], word: best.word };
  }

  function noteFrom(text, amountStr) {
    return text.replace(/20\d{2}[-/年.]\d{1,2}[-/月.]\d{1,2}/g, '')
      .replace(/(?<![\d.])\d{1,2}[-/]\d{1,2}(?![\d.])/g, '')
      .replace(/今天|今日|昨天|昨晚|前天|大前天|上周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]/g, '')
      .replace(/花了|花掉|支出|消费|付了|付款|买了|买|用掉/g, '')
      .replace(/[¥￥]\s*\d+(\.\d{1,2})?/g, '')
      .replace(/\d+(\.\d{1,2})?\s*(块(钱)?|元|rmb|人民币)/gi, '')
      .replace(/\d+(?:\.\d{1,2})?\s*(?:个(?:人)?|位|名|只|条|盒|瓶|杯|份|碗|袋|箱|包|支|根|把|双|对|副|台|部|辆|间|晚|夜|层|排|座|栋|户|家|口|头|匹|枝|朵|枚|束|场|节|集|章|道|题|门|楼|片|粒|颗|棵|本|册|张|页|件|套|斤|两|克|千克|公斤|公里|千米|kg|km|米|厘米|毫米)(?=[\u4e00-\u9fa5A-Za-z])/gi, '')
      .replace(/\d+(\.\d{1,2})?/g, '')
      .replace(/[零一二两三四五六七八九十百千万]+块([一二两三四五六七八九])?/g, '')
      .replace(/[零一二两三四五六七八九十百千万]+$/, '')
      .replace(/\s+/g, '').replace(/^[的了和与以及]+|[的了]+$/g, '').trim();
  }

  function parseSegment(seg, ctx) {
    const amount = parseAmount(seg);
    const date = parseDate(seg);
    const income = isIncome(seg, ctx.incomeWords);
    const mc = matchCategory(seg, ctx.learned, ctx.userWords);
    const note = noteFrom(seg);
    if (isNaN(amount) || amount <= 0) return { invalid: true, text: seg };
    return {
      type: income ? 'income' : 'expense',
      amount: Math.round(amount * 100) / 100,
      categoryId: income ? null : mc.catId,
      incomeCat: income ? matchIncomeCat(seg) : null,
      candidates: income ? [] : mc.candidates,
      date, note: note || (income ? '收入' : '')
    };
  }

  function parseText(raw, ctx) {
    ctx = ctx || {};
    const text = String(raw || '').trim().replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, ''); // 先保护千分位再按逗号拆多笔
    if (!text) return { kind: 'empty' };
    if (/^(帮助|help|怎么用|教程)$/i.test(text)) return { kind: 'help' };
    if (/^(撤销|撤回|取消上一笔|撤销上一笔|记错了|删除上一笔)$/.test(text)) return { kind: 'undo' };
    let m = text.match(/^(?:把)?(?:上一笔|刚才那笔|刚刚那笔|最后一笔)(?:改|修改)?(?:成|为|到)?\s*(.+)$/);
    if (!m) m = text.match(/^改成\s*(.+)$/);
    if (m) {
      const seg = m[1];
      const amount = parseAmount(seg);
      const mc = matchCategory(seg, ctx.learned, ctx.userWords);
      const incCat = isIncome(seg) ? matchIncomeCat(seg) : null;
      const date = /昨天|前天|今天|大前天|\d+月\d+/.test(seg) ? parseDate(seg) : null;
      if (!isNaN(amount) || mc.catId || date || incCat) {
        return { kind: 'modify', amount: isNaN(amount) ? null : amount, categoryId: mc.catId, candidates: mc.candidates, date, incomeCat: incCat };
      }
    }
    if (/^(总览|总账|余额|剩余|还剩多少|预算|报表|汇总|本月|本期)$/.test(text) || /还剩(多少|多少钱)/.test(text)) return { kind: 'query', categoryId: null, explicit: true };
    m = text.match(/^(?:查|查询|看看|看下|查一下|查询一下)\s*(.+)$/);
    if (!m) m = text.match(/^(.+?)(?:花了|用了|支出|消费)(?:多少|多少钱)?$/);
    if (m) {
      const mc = matchCategory(m[1], ctx.learned, ctx.userWords);
      if (mc.catId) return { kind: 'query', categoryId: mc.catId, explicit: true };
      if (/总|全部|所有/.test(m[1])) return { kind: 'query', categoryId: null, explicit: true };
    }
    // 多笔拆分：先按标点拆，再对每段做无分隔连写拆分（日期前缀继承到每一小笔）
    const segs = [];
    for (const s0 of text.split(/[,，、;；\n]+|(?<=.+)\s+和\s*(?=.+)/).map(s => s.trim()).filter(Boolean)) {
      const dm = s0.match(/^((?:今天|今日|昨天|昨晚|前天|大前天|\d{1,2}月\d{1,2}[日号]?|\d{1,2}[-/]\d{1,2}|20\d{2}[-/年.]\d{1,2}[-/月.]\d{1,2}))\s*/);
      const prefix = dm ? dm[1] + ' ' : '';
      const body = dm ? s0.slice(dm[0].length) : s0;
      for (const p of splitLoose(body)) segs.push(prefix + p);
    }
    const items = [];
    for (const seg of segs) items.push(parseSegment(seg, ctx));
    if (items.length && items.every(i => i.invalid)) {
      const hasAmount = items.some(i => !isNaN(parseAmount(i.text)));
      if (!hasAmount) {
        const mc = matchCategory(text, ctx.learned, ctx.userWords);
        if (mc.catId) return { kind: 'query', categoryId: mc.catId, explicit: false };
      }
      return { kind: 'invalid', text };
    }
    return { kind: 'records', items: items.filter(i => !i.invalid) };
  }

  // “饭60骑车50”这类无分隔连写：只按“明确金额候选”的边界切段
  // 字母/品名内数字（A4、T3、iPhone15）、数量词（3个、2斤）、时间/区间里的数字都不算金额
  function splitLoose(seg) {
    const re = /(\d+(?:\.\d{1,2})?(?:\s*(?:块(?:钱)?|元|人民币|rmb|¥|￥)\s*\d{0,2}\s*(?:毛|角)?)?|[零一二两三四五六七八九十百千万]+(?:\s*(?:块(?:钱)?|元)\s*[一二两三四五六七八九]?(?:毛|角)?)?)/gi;
    const matches = [];
    let m;
    while ((m = re.exec(seg))) {
      const raw = m[0], idx = m.index, end = idx + raw.length;
      const before = idx > 0 ? seg[idx - 1] : '';
      const after = end < seg.length ? seg[end] : '';
      const rest = seg.slice(end);
      if (/^\d/.test(raw)) {
        if (/[A-Za-z0-9.]/.test(before) || /[A-Za-z0-9.]/.test(after)) continue; // 品名/英文后缀里的数字
        if (before === ':' || after === ':') continue; // 时间 12:30
        if (/^\s+[A-Za-z]/.test(rest)) continue; // iPhone 15 Pro 这类型号
        if (/^[-\/]\d/.test(rest)) continue; // 3-5、1/2 区间/分数
        if ((before === '-' || before === '/') && /\d$/.test(seg.slice(0, idx - 1))) continue;
        if (NUM_UNIT.test(rest)) continue; // 3个、2斤、12号
      } else {
        const hasCur = /(?:块|元|毛|角)/.test(raw);
        if (!hasCur) {
          if (NUM_UNIT.test(rest)) continue; // 三只松鼠、两斤
          if (!/^\s*$/.test(rest) && !/^\s+/.test(rest)) continue; // 只认句尾或后接空格的裸中文数字
        }
      }
      matches.push({ idx, end });
    }
    if (matches.length < 2) return [seg];
    const out = [];
    for (let i = 0; i < matches.length; i++) {
      const from = i === 0 ? 0 : matches[i - 1].end;
      const head = seg.slice(from, matches[i].idx).replace(/[和再还又\s]/g, '');
      if (!head) return [seg];
      out.push(seg.slice(from, matches[i].end).trim());
    }
    return out.length > 1 ? out : [seg];
  }

  window.Parser = { parseText, parseAmount, parseDate, matchCategory, cn2num, fmtDate, isValidDate };
})();
