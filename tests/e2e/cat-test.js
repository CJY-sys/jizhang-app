// 自定义大类 + 语料库 自动化实测（8124 隔离环境，模拟安卓 WebView 窄屏）
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + (detail !== undefined ? ' | ' + detail : '')); };
const shot = (name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
let page;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => ok('页面 JS 无异常', false, e.message));
  const ls = () => page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')));
  const send = async (text) => { await page.fill('#chat-input', text); await page.click('#btn-send'); await page.waitForTimeout(300); };
  const lastRec = async () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ledgerApp.v1')); return s.records[s.records.length - 1]; });
  const openCats = async () => {
    if (await page.locator('#view-cats.active').count()) return;
    if (await page.locator('#view-settings.active').count()) { await page.click('#btn-settings-back'); await page.waitForTimeout(350); }
    else if (await page.locator('#view-budget.active').count()) { /* already budget */ }
    if (!(await page.locator('#view-budget.active').count())) {
      if (await page.locator('#view-stats.active').count()) { await page.click('#btn-stats-back'); await page.waitForTimeout(350); }
      if (!(await page.locator('#view-ledger.active').count())) {
        const tab = page.locator('.view.active .page-tab[data-v="ledger"]');
        if (await tab.count()) { await tab.first().click(); await page.waitForTimeout(350); }
      }
      await page.click('#btn-budget-mgr'); await page.waitForTimeout(350);
    }
    await page.click('#b-cats'); await page.waitForTimeout(350);
  };
  const backToChat = async () => {
    await page.click('#btn-cats-back'); await page.waitForTimeout(350);
    await page.click('#btn-budget-back'); await page.waitForTimeout(350);
    await page.click('.view.active .page-tab[data-v="chat"]'); await page.waitForTimeout(350);
  };
  try {
    await page.goto('http://127.0.0.1:8124/');
    await page.waitForFunction('window.__APP_READY === true');
    await page.evaluate(() => { localStorage.clear(); });
    await page.reload();
    await page.waitForFunction('window.__APP_READY === true');

    // ---------- 1. 初始大类表 ----------
    const init = await page.evaluate(() => ({ n: CATEGORIES.length, last: CATEGORIES[CATEGORIES.length - 1].name, first: CATEGORIES[0].name, uncat: CATEGORY_MAP.uncat.name }));
    ok('初始 12 个大类（11 内置 + 未分类）', init.n === 12 && init.last === '未分类' && init.first === '餐饮', JSON.stringify(init));
    // 分类管理入口已从设置页移到「账本 → 预算管理 → 子账本下面」
    await page.click('.view.active .page-tab[data-v="ledger"]'); await page.waitForTimeout(350);
    await page.click('#btn-budget-mgr'); await page.waitForTimeout(350);
    const groupIds = await page.evaluate(() => [...document.querySelectorAll('#budget-scroll .set-group')].map(g => g.id).filter(Boolean));
    ok('预算管理页：分类组在子账本下面', groupIds.includes('set-ledgers') && groupIds.includes('set-cats') && groupIds.indexOf('set-cats') > groupIds.indexOf('set-ledgers'), groupIds.join(','));
    ok('预算管理页有分类管理按钮', await page.locator('#set-cats #b-cats').count() === 1);
    await shot('0-budget-groups');
    await page.click('#btn-budget-back'); await page.waitForTimeout(350);
    await page.click('#btn-open-settings2'); await page.waitForTimeout(350);
    ok('设置页已移除分类入口', await page.locator('#s-cats').count() === 0);
    await page.click('#btn-settings-back'); await page.waitForTimeout(350);
    await page.click('#btn-budget-mgr'); await page.waitForTimeout(350);
    await page.click('#b-cats'); await page.waitForTimeout(350);
    ok('分类管理页 12 行', await page.locator('#cats-scroll .cat-row').count() === 12);
    ok('未分类行没有按钮', await page.locator('#cats-scroll .cat-row:last-child button').count() === 0);
    const imgs = await page.evaluate(() => [...document.querySelectorAll('#cats-scroll img.icon-img')].map(i => i.naturalWidth));
    ok('未分类图标图片加载成功', imgs.length === 1 && imgs[0] > 0, JSON.stringify(imgs));
    await shot('1-cats-page');

    // ---------- 2. 候选大类 → 宠物 ----------
    await page.click('#cm-presets'); await page.waitForTimeout(250);
    ok('候选大类 17 个', await page.locator('#cm-preset-grid .preset-item').count() === 17);
    const pimgs = await page.evaluate(() => [...document.querySelectorAll('#cm-preset-grid img.icon-img')].map(i => i.naturalWidth));
    ok('候选图标全部加载', pimgs.length === 17 && pimgs.every(w => w > 0), JSON.stringify(pimgs));
    await shot('2-presets');
    await page.click('#cm-preset-grid [data-key="pet"]'); await page.waitForTimeout(250);
    ok('添加后直接打开语料库', await page.locator('.modal h2').innerText() === '「宠物」语料库');
    const petBuiltin = await page.evaluate(() => CATEGORY_MAP[CATEGORIES.find(c => c.name === '宠物').id].presetKeywords.length);
    ok('候选大类自带内置语料（宠物 45 词）', petBuiltin === 45, 'builtin=' + petBuiltin);
    ok('内置语料区列出全部词条', await page.locator('#cw-builtin .kw-tag').count() === 45);
    ok('内置语料不可删除', await page.locator('#cw-builtin b[data-del]').count() === 0);
    ok('自加语料初始为空', await page.locator('#cw-list .kw-tag').count() === 0);
    await page.click('#cw-builtin summary'); await page.waitForTimeout(200);
    await shot('3-words-empty');
    await page.click('#cw-builtin summary'); await page.waitForTimeout(150);
    await page.fill('#cw-input', '逗猫棒 猫薄荷'); await page.click('#cw-add'); await page.waitForTimeout(150);
    ok('补充两个不同说法 → 2', await page.locator('#cw-list .kw-tag').count() === 2);
    await page.fill('#cw-input', '12345'); await page.click('#cw-add'); await page.waitForTimeout(150);
    ok('纯数字被拒绝', await page.locator('#cw-list .kw-tag').count() === 2);
    await page.fill('#cw-input', '猫粮'); await page.click('#cw-add'); await page.waitForTimeout(150);
    ok('内置已有的词不重复加入', await page.locator('#cw-list .kw-tag').count() === 2);
    await page.click('#cw-list b[data-del="逗猫棒"]'); await page.waitForTimeout(150);
    ok('点 × 删自加词 → 1', await page.locator('#cw-list .kw-tag').count() === 1);
    await shot('4-words-filled');
    await page.click('#cw-done'); await page.waitForTimeout(250);
    ok('分类管理页 13 行', await page.locator('#cats-scroll .cat-row').count() === 13);
    let s = await ls();
    const petId = s.customCats[0].id;
    ok('存档：1 个自建大类、1 个自加词', s.customCats.length === 1 && s.customCats[0].name === '宠物' && s.catKeywords[petId].length === 1, JSON.stringify(s.catKeywords[petId]));
    await backToChat();

    // ---------- 3. 识别：内置语料 + 自加语料 ----------
    await send('猫粮 120');
    let r = await lastRec();
    ok('“猫粮 120” 靠内置语料记到宠物', r.categoryId === petId && r.amount === 120, r.categoryId + ' ' + r.note);
    await send('冻干 30');
    r = await lastRec();
    ok('“冻干 30” 靠内置语料记到宠物', r.categoryId === petId);
    await send('宠物 50');
    r = await lastRec();
    ok('大类名直接命中宠物', r.categoryId === petId);
    await send('疫苗 80');
    r = await lastRec();
    ok('未加词的“疫苗”仍归医疗', r.categoryId === 'medical', r.categoryId);
    await shot('5-chat-pet');

    // ---------- 4. 内置大类语料库：用户词优先于内置词 ----------
    await openCats();
    await page.click('#cats-scroll .cat-row:nth-child(2) [data-words]'); await page.waitForTimeout(250);
    ok('内置大类语料库弹层标题', (await page.locator('.modal h2').innerText()) === '「餐饮」语料库');
    ok('内置大类也显示内置语料', await page.locator('#cw-builtin .kw-tag').count() > 100);
    ok('内置大类自加语料初始为空', await page.locator('#cw-list .kw-tag').count() === 0);
    await page.fill('#cw-input', '纸巾'); await page.press('#cw-input', 'Enter'); await page.waitForTimeout(150);
    ok('回车添加“纸巾”', await page.locator('#cw-list .kw-tag').count() === 1);
    await page.click('#cw-done'); await page.waitForTimeout(250);
    await backToChat();
    await send('纸巾 12.9');
    r = await lastRec();
    ok('加了词后“纸巾”归餐饮（原本日用）', r.categoryId === 'dining', r.categoryId);
    await openCats();
    await page.click('#cats-scroll .cat-row:nth-child(2) [data-words]'); await page.waitForTimeout(250);
    await page.click('#cw-list b[data-del="纸巾"]'); await page.waitForTimeout(150);
    await page.click('#cw-done'); await page.waitForTimeout(250);
    await backToChat();
    await send('纸巾 9.9');
    r = await lastRec();
    ok('删词后“纸巾”回到日用', r.categoryId === 'housing', r.categoryId);

    // ---------- 5. 新建自定义大类（首字色块） ----------
    await openCats();
    await page.click('#cm-new'); await page.waitForTimeout(250);
    await page.fill('#ce-name', '手办');
    await page.click('#ce-colors button[data-color="#B7A6E8"]');
    await shot('6-new-cat');
    await page.click('#ce-save'); await page.waitForTimeout(250);
    s = await ls();
    ok('新建“手办”成功', s.customCats.length === 2 && s.customCats[1].name === '手办' && s.customCats[1].icon === 'text');
    await page.click('#cm-new'); await page.waitForTimeout(250);
    await page.fill('#ce-name', '餐饮'); await page.click('#ce-save'); await page.waitForTimeout(250);
    s = await ls();
    ok('重名被拒绝', s.customCats.length === 2 && await page.locator('.modal-mask').count() === 1);
    await page.click('#ce-cancel'); await page.waitForTimeout(250);
    await backToChat();
    await send('手办 200');
    r = await lastRec();
    const shoubanId = s.customCats[1].id;
    ok('“手办 200” 归自建大类（原本娱乐）', r.categoryId === shoubanId, r.categoryId);
    await page.click('.view.active .page-tab[data-v="ledger"]'); await page.waitForTimeout(450);
    const q = await page.evaluate(() => ({ imgs: [...document.querySelectorAll('#quick-cats img.icon-img')].map(i => i.naturalWidth), tiles: document.querySelectorAll('#quick-cats .icon-text').length, n: document.querySelectorAll('#quick-cats .quick-cat').length }));
    ok('账本页快捷分类：图片图标 + 首字色块都在', q.n === 14 && q.imgs.length === 2 && q.imgs.every(w => w > 0) && q.tiles === 1, JSON.stringify(q));
    await shot('7-ledger-custom');

    // ---------- 6. 子账本自定义识别词（旧问题） ----------
    await page.click('#btn-add-ledger'); await page.waitForTimeout(250);
    ok('子账本弹层不含未分类', await page.locator('#l-cats .quick-cat').count() === 13);
    await page.click('#l-cats [data-cat="dining"]');
    await page.fill('#l-budget', '1000'); await page.fill('#l-kw', '公司食堂,加班餐');
    await page.click('#l-save'); await page.waitForTimeout(300);
    s = await ls();
    ok('子账本识别词进语料库', s.catKeywords.dining.join(',') === '公司食堂,加班餐' && s.ledgers[0].categoryId === 'dining', JSON.stringify(s.catKeywords.dining));
    await page.click('.view.active .page-tab[data-v="chat"]'); await page.waitForTimeout(350);
    await send('公司食堂 30');
    r = await lastRec();
    ok('“公司食堂 30” 归餐饮并进子账本', r.categoryId === 'dining' && r.ledgerId === s.ledgers[0].id, r.categoryId + ' ' + r.ledgerId);

    // ---------- 7. 删除确认弹窗 + 流水归未分类 ----------
    await openCats();
    await page.click(`#cats-scroll [data-edit="${shoubanId}"]`); await page.waitForTimeout(250);
    await page.click('#ce-del'); await page.waitForTimeout(250);
    const delText = await page.locator('.modal .cm-note').innerText();
    ok('删除弹窗提示流水条数', /1\s*条流水/.test(delText) && delText.includes('未分类'), delText.replace(/\s+/g, ' '));
    await shot('8-delete-confirm');
    await page.click('#cd-cancel'); await page.waitForTimeout(250);
    ok('取消后回到编辑弹层', (await page.locator('.modal h2').innerText()) === '编辑大类');
    await page.click('#ce-del'); await page.waitForTimeout(250);
    await page.click('#cd-ok'); await page.waitForTimeout(300);
    s = await ls();
    const moved = s.records.find(x => x.note === '手办');
    ok('删除后大类消失', s.customCats.length === 1 && await page.locator('#cats-scroll .cat-row').count() === 13);
    ok('流水归到未分类且没被删', moved && moved.categoryId === 'uncat' && s.records.length === 8 && s.ledgers.length === 1, JSON.stringify(moved));
    await shot('9-after-delete');
    await backToChat();
    await page.click('.view.active .page-tab[data-v="ledger"]'); await page.waitForTimeout(450);
    const flowCats = await page.evaluate(() => [...document.querySelectorAll('#flow-list .flow-item .cat')].map(e => e.textContent.trim()));
    ok('流水列表显示未分类', flowCats.includes('未分类'), flowCats.join('|'));

    // ---------- 8. 选类：常用按钮 + 全部大类弹层 ----------
    await page.click('.view.active .page-tab[data-v="chat"]'); await page.waitForTimeout(350);
    await send('随便什么 33');
    const btns = await page.evaluate(() => [...document.querySelectorAll('#chat-list .msg:last-child .msg-actions button')].map(b => b.textContent));
    ok('未识别时给常用大类 + 全部大类', btns.length === 7 && btns[btns.length - 1] === '全部大类…', btns.join('|'));
    await page.click('#chat-list .msg:last-child .msg-actions button:last-child'); await page.waitForTimeout(250);
    ok('全部大类弹层 13 个', await page.locator('#cp-cats .quick-cat').count() === 13);
    await shot('10-pick-all');
    await page.click(`#cp-cats [data-cat="${petId}"]`); await page.waitForTimeout(350);
    r = await lastRec();
    s = await ls();
    ok('弹层选宠物后入账并记住这个词', r.categoryId === petId && (s.learned[petId] || []).includes('随便什么'), JSON.stringify(s.learned[petId]));

    // ---------- 9. 记一笔弹层 / 统计页 ----------
    await page.click('.view.active .page-tab[data-v="ledger"]'); await page.waitForTimeout(450);
    await page.click('#btn-fab'); await page.waitForTimeout(250);
    ok('记一笔弹层 13 个大类', await page.locator('#m-cats .quick-cat').count() === 13);
    await page.click('#m-cats [data-cat="uncat"]'); await page.fill('#m-amount', '6.6'); await page.fill('#m-note', '先放着');
    await page.click('#m-save'); await page.waitForTimeout(300);
    r = await lastRec();
    ok('手动记一笔到未分类', r.categoryId === 'uncat' && r.amount === 6.6);
    await page.click('#btn-stats'); await page.waitForTimeout(450);
    const legend = await page.evaluate(() => [...document.querySelectorAll('#ring-legend .legend-row')].map(e => e.textContent.trim()));
    ok('统计页占比含未分类', legend.some(t => t.startsWith('未分类')), legend.join('|'));
    await shot('11-stats');
    await page.click('#btn-stats-back'); await page.waitForTimeout(350);

    // ---------- 10. 备份导出 → 清空 → 导入 ----------
    await page.click('#btn-open-settings2'); await page.waitForTimeout(350);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#s-export')]);
    const file = path.join(SHOTS, 'backup.json');
    await dl.saveAs(file);
    const before = await ls();
    await page.click('#s-clear'); await page.waitForTimeout(600);
    s = await ls();
    ok('清空后自建大类和语料库都清掉', s.customCats.length === 0 && Object.keys(s.catKeywords).length === 0 && s.records.length === 0);
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#s-import')]);
    await fc.setFiles(file); await page.waitForTimeout(800);
    s = await ls();
    ok('导入后大类、语料库、流水原样回来', s.customCats.length === 1 && s.customCats[0].name === '宠物' && s.catKeywords[petId].length === 1 && s.records.length === before.records.length && s.ledgers.length === 1, JSON.stringify({ cats: s.customCats.length, kw: s.catKeywords[petId] && s.catKeywords[petId].length, recs: s.records.length }));
    await openCats();
    await shot('12-after-import');

    // ---------- 11. 旧数据迁移 ----------
    await page.evaluate(() => {
      const old = { records: [{ id: 'r1', type: 'expense', amount: 20, categoryId: 'dining', ledgerId: 'l1', note: '旧流水', date: '2026-12-23', createdAt: 1 }], ledgers: [{ id: 'l1', categoryId: 'dining', budget: 500, keywords: ['拼好饭', '公司食堂'] }], learned: { dining: ['拼好饭'] }, piggy: { total: 0, settled: {}, logs: [] }, settings: { resetDay: 1, theme: 'yellow', mode: 'light', ai: { enabled: false, baseUrl: '', apiKey: '', model: '' } }, chat: [], lastAction: null };
      localStorage.setItem('ledgerApp.v1', JSON.stringify(old));
    });
    await page.reload();
    await page.waitForFunction('window.__APP_READY === true');
    s = await ls();
    ok('旧备份：子账本识别词并入语料库', (!s.customCats || s.customCats.length === 0) && s.catKeywords.dining.join(',') === '拼好饭,公司食堂' && s.ledgers[0].keywords.length === 0, JSON.stringify(s.catKeywords));
    await send('拼好饭 20');
    r = await lastRec();
    ok('旧数据里“拼好饭 20” 归餐饮', r.categoryId === 'dining');

    // ---------- 12. 候选大类内置语料压过全局内置词 ----------
    await openCats();
    await page.click('#cm-presets'); await page.waitForTimeout(250);
    await page.click('#cm-preset-grid [data-key="digital"]'); await page.waitForTimeout(250);
    const digitalId = await page.evaluate(() => CATEGORIES.find(c => c.name === '数码').id);
    const digitalBuiltin = await page.evaluate(id => CATEGORY_MAP[id].presetKeywords.length, digitalId);
    ok('数码自带内置语料（69 词）', digitalBuiltin === 69, 'builtin=' + digitalBuiltin);
    await page.click('#cw-done'); await page.waitForTimeout(250);
    await backToChat();
    await send('手机 5000');
    r = await lastRec();
    ok('“手机 5000” 靠内置语料归数码（压过购物）', r.categoryId === digitalId, r.categoryId);
    await send('手机壳 30');
    r = await lastRec();
    ok('“手机壳 30” 同样归数码', r.categoryId === digitalId, r.categoryId);

    // ---------- 13. 深色模式 ----------
    await page.click('#btn-open-settings'); await page.waitForTimeout(350);
    await page.selectOption('#s-mode', 'dark'); await page.waitForTimeout(200);
    await openCats();
    await page.click('#cm-presets'); await page.waitForTimeout(250);
    await shot('13-dark-presets');
    await page.click('#cm-preset-close'); await page.waitForTimeout(250);
    await page.click('#cm-new'); await page.waitForTimeout(250);
    await page.fill('#ce-name', '露营');
    await shot('14-dark-new');
  } catch (e) {
    ok('测试脚本异常', false, e.stack || String(e));
    try { await shot('error'); } catch (_) { }
  }
  const fail = results.filter(x => !x.pass);
  console.log(`\n合计 ${results.length} 项，通过 ${results.length - fail.length}，失败 ${fail.length}`);
  await browser.close();
  process.exit(fail.length ? 1 : 0);
})();
