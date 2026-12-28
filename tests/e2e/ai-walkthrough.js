// AI 模型区模拟真机 WebView 走查：360px 窄屏 + Android WebView UA + mock AI 服务
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); };

// ---------- mock AI 服务 ----------
const aiRequests = [];
const MODELS = ['deepseek-chat', 'deepseek-reasoner', 'qwen-plus', 'qwen-max', 'glm-4-flash', 'glm-4-plus', 'moonshot-v1-8k', 'moonshot-v1-32k', 'gpt-4o-mini', 'doubao-pro-32k', 'yi-lightning', 'step-2-mini'];
const mock = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/v1/models') {
      aiRequests.push({ path: u.pathname + u.search });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: MODELS.map(id => ({ id, object: 'model' })) }));
      return;
    }
    if (u.pathname === '/paged/v1/models') {
      const all = Array.from({ length: 205 }, (_, i) => 'model-' + String(i).padStart(3, '0'));
      const after = u.searchParams.get('after') || u.searchParams.get('after_id');
      const start = after && all.includes(after) ? all.indexOf(after) + 1 : 0;
      const page = all.slice(start, start + 100);
      aiRequests.push({ path: u.pathname + u.search });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: page.map(id => ({ id, object: 'model' })), has_more: start + page.length < all.length, last_id: page[page.length - 1] }));
      return;
    }
    if (u.pathname === '/v1/chat/completions') {
      const payload = JSON.parse(body || '{}');
      aiRequests.push({ path: u.pathname, payload });
      const sys = payload.messages?.[0]?.content || '';
      const content = sys.includes('记账解析器')
        ? JSON.stringify({ items: [{ type: 'expense', amount: 15, category: '餐饮', date: '2026-12-22', note: '午饭' }] })
        : '这是模拟 AI 回答：本期支出主要集中在餐饮，建议保持。';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      return;
    }
    res.writeHead(404); res.end('404');
  });
});

(async () => {
  await new Promise(r => mock.listen(8399, '127.0.0.1', r));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; 2304FPN6DC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36'
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => ok('页面 JS 无异常', false, e.message));
  try {
    await page.goto('http://127.0.0.1:8124/');
    await page.waitForFunction('window.__APP_READY === true', { timeout: 15000 });
    ok('App 启动就绪', true);

    // 先记一笔本地账，供 AI 上下文校验
    await page.evaluate(() => {
      const i = document.querySelector('#chat-input');
      i.value = '午饭 15'; i.dispatchEvent(new Event('input'));
      document.querySelector('#btn-send').click();
    });
    await page.waitForTimeout(400);
    const localOk = await page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')).records.some(r => r.note === '午饭' && r.amount === 15));
    ok('本地记账不受影响（午饭 15 已入账）', localOk);

    // 进入设置页
    await page.evaluate(() => document.querySelector('.page-tab[data-v="settings"]').click());
    await page.waitForTimeout(450);

    // 1) 整行布局 + 输入框 48px + 获取模型横排
    const layout = await page.evaluate(() => {
      const row = document.querySelector('.model-row');
      const span = row.querySelector(':scope > span');
      const input = document.querySelector('#s-ai-model');
      const btn = document.querySelector('#s-ai-load-models');
      const cs = getComputedStyle(row);
      const ri = input.getBoundingClientRect(), rb = btn.getBoundingClientRect(), rr = row.getBoundingClientRect(), rs = span.getBoundingClientRect();
      return {
        flexDirection: cs.flexDirection,
        rowWidth: rr.width, spanWidth: rs.width,
        inputHeight: ri.height,
        btnHeight: rb.height, btnWhiteSpace: getComputedStyle(btn).whiteSpace, btnFlexShrink: getComputedStyle(btn).flexShrink,
        sameLine: Math.abs(ri.top - rb.top) < 12,
        btnText: btn.textContent,
        btnFontSize: getComputedStyle(btn).fontSize
      };
    });
    ok('模型区整行布局（column）', layout.flexDirection === 'column', JSON.stringify({ flexDirection: layout.flexDirection, rowWidth: layout.rowWidth, spanWidth: layout.spanWidth }));
    const pickerWidth = await page.evaluate(() => document.querySelector('.model-picker').getBoundingClientRect().width);
    ok('标题说明占满一行', Math.abs(layout.spanWidth - pickerWidth) < 2 && Math.abs(layout.spanWidth - (layout.rowWidth - 40)) < 2, `span ${layout.spanWidth}px = 内容行宽（行宽 ${layout.rowWidth} 含左右 padding 40）`);
    ok('输入框高度 ≥ 48px', layout.inputHeight >= 48, '实际 ' + layout.inputHeight + 'px');
    ok('获取模型按钮横排同行', layout.sameLine && layout.btnWhiteSpace === 'nowrap' && layout.btnFlexShrink === '0' && layout.btnHeight < 56,
      `按钮高 ${layout.btnHeight}px 字号 ${layout.btnFontSize} whiteSpace=${layout.btnWhiteSpace} flexShrink=${layout.btnFlexShrink}`);

    // 同区"测试连接"等 mini-btn 也不许竖排
    const miniBtns = await page.evaluate(() => [...document.querySelectorAll('.ai-group .mini-btn')].map(b => {
      const r = b.getBoundingClientRect();
      return { text: b.textContent, height: r.height, whiteSpace: getComputedStyle(b).whiteSpace, flexShrink: getComputedStyle(b).flexShrink };
    }));
    ok('AI 区全部按钮不竖排（含测试连接）', miniBtns.every(b => b.height < 56 && b.whiteSpace === 'nowrap' && b.flexShrink === '0'), JSON.stringify(miniBtns));

    // AI 组滚入视口并截图
    await page.evaluate(() => document.querySelector('.ai-group').scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS, '1-settings-ai-360px.png') });

    // 2) 填地址与 Key，点获取模型
    await page.evaluate(() => {
      const url = document.querySelector('#s-ai-url');
      url.value = 'http://127.0.0.1:8399'; url.dispatchEvent(new Event('change'));
      const key = document.querySelector('#s-ai-key');
      key.value = 'test-key'; key.dispatchEvent(new Event('change'));
      document.querySelector('#s-ai-load-models').click();
    });
    await page.waitForFunction(() => document.querySelector('#s-ai-model-dropdown').classList.contains('show') && document.querySelectorAll('#s-ai-model-dropdown button').length > 0, { timeout: 15000 });
    const fetched = await page.evaluate(() => document.querySelectorAll('#s-ai-model-dropdown button').length);
    ok('获取模型成功并弹出下拉', fetched === MODELS.length, `下拉 ${fetched} 项`);
    const scrollInfo = await page.evaluate(() => {
      const d = document.querySelector('#s-ai-model-dropdown');
      const cs = getComputedStyle(d);
      return { overflowY: cs.overflowY, touchAction: cs.touchAction, scrollable: d.scrollHeight > d.clientHeight, count: d.querySelectorAll('button').length };
    });
    ok('模型下拉可上下滚动', scrollInfo.overflowY === 'auto' && scrollInfo.touchAction === 'pan-y' && scrollInfo.scrollable, JSON.stringify(scrollInfo));

    // 3) 下拉不被 set-group 裁剪（超出组底区域仍可命中按钮）
    const clip = await page.evaluate(() => {
      const group = document.querySelector('.ai-group');
      const dd = document.querySelector('#s-ai-model-dropdown');
      const overflow = getComputedStyle(group).overflow;
      const gd = group.getBoundingClientRect(), dr = dd.getBoundingClientRect();
      let hit = null;
      if (dr.bottom > gd.bottom + 4) {
        const y = Math.min(dr.bottom - 12, gd.bottom + 30);
        const el = document.elementFromPoint(dr.left + dr.width / 2, y);
        hit = el ? (el.closest('.model-dropdown') ? 'dropdown' : el.tagName + '.' + el.className) : 'null';
      }
      return { overflow, groupBottom: gd.bottom, ddBottom: dr.bottom, ddHeight: dr.height, hit };
    });
    ok('AI 组 overflow:visible，下拉不被裁剪', clip.overflow === 'visible' && (clip.ddBottom <= clip.groupBottom || clip.hit === 'dropdown'), JSON.stringify(clip));
    await page.screenshot({ path: path.join(SHOTS, '2-model-dropdown-open.png') });

    // 4) 搜索过滤
    await page.evaluate(() => {
      const i = document.querySelector('#s-ai-model');
      i.value = 'deepseek'; i.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);
    const filtered = await page.evaluate(() => [...document.querySelectorAll('#s-ai-model-dropdown button')].map(b => b.textContent));
    ok('输入关键字即时过滤', filtered.length === 2 && filtered.every(t => t.includes('deepseek')), JSON.stringify(filtered));

    // 5) 拖动不误选
    const drag = await page.evaluate(() => {
      const d = document.querySelector('#s-ai-model-dropdown');
      const b = d.querySelector('button');
      const before = document.querySelector('#s-ai-model').value;
      const o = { bubbles: true, clientX: 20, clientY: 20 };
      b.dispatchEvent(new PointerEvent('pointerdown', o));
      b.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 20, clientY: 100 }));
      b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 20, clientY: 100 }));
      b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return { before, after: document.querySelector('#s-ai-model').value, open: d.classList.contains('show') };
    });
    ok('拖动下拉不误选模型', drag.before === drag.after && drag.open, JSON.stringify(drag));
    // 5.1 正常点选即保存
    await page.locator('#s-ai-model-dropdown button').filter({ hasText: 'deepseek-chat' }).click();
    await page.waitForTimeout(250);
    const saved = await page.evaluate(() => ({
      model: document.querySelector('#s-ai-model').value,
      ls: JSON.parse(localStorage.getItem('ledgerApp.v1')).settings.ai.model,
      closed: !document.querySelector('#s-ai-model-dropdown').classList.contains('show')
    }));
    ok('点选模型即保存并收起下拉', saved.model === 'deepseek-chat' && saved.ls === 'deepseek-chat' && saved.closed, JSON.stringify(saved));

    // 6) 测试连接
    await page.evaluate(() => document.querySelector('#s-ai-test').click());
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('连接成功'), { timeout: 15000 });
    const testToast = await page.evaluate(() => document.querySelector('#toast').textContent);
    ok('测试连接成功', true, testToast);
    await page.screenshot({ path: path.join(SHOTS, '3-ai-test-connected.png') });

    // 7) 开启 AI，回聊天发"总结一下这个月"
    await page.evaluate(() => {
      const on = document.querySelector('#s-ai-on');
      on.value = '1'; on.dispatchEvent(new Event('change'));
      document.querySelector('#btn-settings-back').click();
    });
    await page.waitForTimeout(450);
    await page.evaluate(() => document.querySelector('.page-tab[data-v="chat"]').click());
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      const i = document.querySelector('#chat-input');
      i.value = '总结一下这个月'; i.dispatchEvent(new Event('input'));
      document.querySelector('#btn-send').click();
    });
    await page.waitForFunction(() => {
      const texts = [...document.querySelectorAll('#chat-list .msg.bot .msg-text')];
      return texts.some(t => t.textContent.includes('模拟 AI 回答'));
    }, { timeout: 20000 });
    const answerReq = aiRequests.filter(r => r.path === '/v1/chat/completions').pop();
    const sysText = answerReq?.payload?.messages?.[0]?.content || '';
    ok('AI 问答返回并渲染', true);
    ok('AI 请求携带账单摘要与流水上下文', sysText.includes('本期结余') && sysText.includes('午饭'), `system 长度 ${sysText.length}`);
    await page.screenshot({ path: path.join(SHOTS, '4-chat-ai-answer.png') });

    // 7.1 只提到分类名（含两个字的自建大类）时，不能被本地识别成 0 元记录
    for (const text of ['餐饮', '我想了解一下餐饮', '餐饮是一个大类', '餐饮这两个字']) {
      const before = await page.evaluate(() => ({ chat: document.querySelectorAll('#chat-list .msg').length, recs: JSON.parse(localStorage.getItem('ledgerApp.v1')).records.length }));
      await page.evaluate(t => {
        const i = document.querySelector('#chat-input');
        i.value = t; i.dispatchEvent(new Event('input'));
        document.querySelector('#btn-send').click();
      }, text);
      await page.waitForFunction(n => document.querySelectorAll('#chat-list .msg').length >= n + 2, before.chat, { timeout: 20000 });
      await page.waitForTimeout(200);
      const after = await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('ledgerApp.v1'));
        const bots = [...document.querySelectorAll('#chat-list .msg.bot .msg-text')];
        return { recs: s.records.length, bot: bots[bots.length - 1]?.textContent || '' };
      });
      ok(`分类名咨询「${text}」交给 AI、不产生记录`, after.recs === before.recs && after.bot.includes('模拟 AI 回答'), `records ${before.recs}->${after.recs} bot="${after.bot}"`);
    }

    // 7.2 明确查询仍本地处理，不再回“支出 0.00 元”
    {
      const before = await page.evaluate(() => ({ chat: document.querySelectorAll('#chat-list .msg').length, recs: JSON.parse(localStorage.getItem('ledgerApp.v1')).records.length }));
      await page.evaluate(() => {
        const i = document.querySelector('#chat-input');
        i.value = '查餐饮'; i.dispatchEvent(new Event('input'));
        document.querySelector('#btn-send').click();
      });
      await page.waitForFunction(n => document.querySelectorAll('#chat-list .msg').length >= n + 2, before.chat, { timeout: 20000 });
      await page.waitForTimeout(200);
      const after = await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('ledgerApp.v1'));
        const bots = [...document.querySelectorAll('#chat-list .msg.bot .msg-text')];
        return { recs: s.records.length, bot: bots[bots.length - 1]?.textContent || '' };
      });
      ok('明确查询「查餐饮」仍走本地', after.recs === before.recs && after.bot.includes('本期「餐饮」') && after.bot.includes('15.00'), after.bot);
    }

    // 7.3 正常本地记账不受影响
    {
      const before = await page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')).records.length);
      await page.evaluate(() => {
        const i = document.querySelector('#chat-input');
        i.value = '午饭 15'; i.dispatchEvent(new Event('input'));
        document.querySelector('#btn-send').click();
      });
      await page.waitForFunction(n => JSON.parse(localStorage.getItem('ledgerApp.v1')).records.length > n, before, { timeout: 20000 });
      const after = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ledgerApp.v1')); const r = s.records[s.records.length - 1]; return { n: s.records.length, amount: r.amount, note: r.note }; });
      ok('开启 AI 后「午饭 15」仍本地记账', after.n === before + 1 && after.amount === 15 && after.note === '午饭', JSON.stringify(after));
    }

    // 7.4 分页模型列表：不能只取第一页，也不能被 100 条截断
    await page.evaluate(() => document.querySelector('.page-tab[data-v="settings"]').click());
    await page.waitForTimeout(450);
    await page.evaluate(() => {
      const url = document.querySelector('#s-ai-url');
      url.value = 'http://127.0.0.1:8399/paged'; url.dispatchEvent(new Event('change'));
      const key = document.querySelector('#s-ai-key');
      key.value = 'test-key'; key.dispatchEvent(new Event('change'));
      document.querySelector('#s-ai-load-models').click();
    });
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('205') && document.querySelectorAll('#s-ai-model-dropdown button').length > 0, { timeout: 20000 });
    const pagedTop = await page.evaluate(() => {
      const dd = document.querySelector('#s-ai-model-dropdown');
      const bs = [...dd.querySelectorAll('button')];
      return { domCount: bs.length, first: bs[0]?.textContent, scrollHeight: dd.scrollHeight, clientHeight: dd.clientHeight, toast: document.querySelector('#toast').textContent };
    });
    // 虚拟列表：DOM 只挂载可视窗口附近；滚到底部仍应看到完整的最后一个模型
    await page.evaluate(() => { const dd = document.querySelector('#s-ai-model-dropdown'); dd.scrollTop = dd.scrollHeight; dd.dispatchEvent(new Event('scroll')); });
    await page.waitForFunction(() => [...document.querySelectorAll('#s-ai-model-dropdown button')].some(b => b.textContent === 'model-204'), { timeout: 5000 });
    const pagedBottom = await page.evaluate(() => {
      const dd = document.querySelector('#s-ai-model-dropdown');
      const bs = [...dd.querySelectorAll('button')];
      return { domCount: bs.length, first: bs[0]?.textContent, last: bs[bs.length - 1]?.textContent, scrollTop: dd.scrollTop };
    });
    ok('分页模型列表完整（205 个，虚拟列表）', pagedTop.first === 'model-000' && pagedBottom.last === 'model-204' && pagedTop.toast.includes('205') && pagedTop.domCount < 205 && pagedTop.scrollHeight >= 205 * 46, JSON.stringify({ top: pagedTop, bottom: pagedBottom }));
    await page.screenshot({ path: path.join(SHOTS, '4b-models-paged.png') });

    // 8) 320px 超窄屏回归（分屏/小窗场景）
    await page.setViewportSize({ width: 320, height: 700 });
    await page.evaluate(() => { document.querySelector('.page-tab[data-v="settings"]').click(); });
    await page.waitForTimeout(450);
    await page.evaluate(() => document.querySelector('.ai-group').scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(150);
    const narrow = await page.evaluate(() => {
      const input = document.querySelector('#s-ai-model'), btn = document.querySelector('#s-ai-load-models');
      const ri = input.getBoundingClientRect(), rb = btn.getBoundingClientRect();
      return { sameLine: Math.abs(ri.top - rb.top) < 12, btnHeight: rb.height, btnWidth: rb.width, inputWidth: ri.width, overflowX: document.documentElement.scrollWidth > 321 };
    });
    ok('320px 超窄屏按钮仍横排、无横向溢出', narrow.sameLine && narrow.btnHeight < 56 && !narrow.overflowX, JSON.stringify(narrow));
    await page.screenshot({ path: path.join(SHOTS, '5-settings-ai-320px.png') });

    // 9) 深色模式回归
    await page.setViewportSize({ width: 360, height: 780 });
    await page.evaluate(() => {
      const m = document.querySelector('#s-mode');
      m.value = 'dark'; m.dispatchEvent(new Event('change'));
      document.querySelector('.ai-group').scrollIntoView({ block: 'start' });
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, '6-settings-ai-dark.png') });
    ok('深色模式渲染', true);
  } catch (e) {
    ok('走查流程异常中断', false, e.message);
    try { await page.screenshot({ path: path.join(SHOTS, 'error.png') }); } catch (_) { }
  } finally {
    await browser.close();
    mock.close();
  }
  const fails = results.filter(r => !r.pass);
  console.log('\n===== 汇总: ' + (results.length - fails.length) + '/' + results.length + ' 通过 =====');
  fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify(results, null, 2));
  process.exit(fails.length ? 1 : 0);
})();
