// v1.38 修复项 UI 回归：负百分比、转账保护、聊天卡刷新、子账本换类、备份 Key、旧备份、减少动态效果
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, pass, detail) => { results.push({ name, pass: !!pass }); console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + (detail !== undefined ? ' | ' + detail : '')); };

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => { pageErrors.push(e.message); console.log('PAGEERROR', e.message); });
  const ls = () => page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')));
  const waitReady = () => page.waitForFunction('window.__APP_READY === true', { timeout: 15000 });
  const seed = {
    settings: { resetDay: 1, cycleAnchor: null, initialBalance: 0, theme: 'yellow', mode: 'system', ai: { enabled: false, baseUrl: 'https://example.com', apiKey: 'sk-secret', model: 'mock-model' } },
    ledgers: [{ id: 'l1', categoryId: 'dining', budget: 100, keywords: [] }],
    records: [
      { id: 'r1', type: 'income', amount: 100, categoryId: null, ledgerId: null, note: '工资', date: '2026-12-05', createdAt: 1, incomeCat: '工资' },
      { id: 'r2', type: 'expense', amount: 150, categoryId: 'dining', ledgerId: 'l1', note: '午饭', date: '2026-12-10', createdAt: 2, incomeCat: null },
      { id: 'r3', type: 'expense', amount: 10, categoryId: null, ledgerId: null, note: '储蓄罐存入', date: '2026-12-11', createdAt: 3, incomeCat: null, transfer: true }
    ],
    piggy: { total: 10, settled: {}, logs: [{ type: 'in', amount: 10, at: 3 }] }
  };
  try {
    await page.goto('http://127.0.0.1:8124/');
    await waitReady();
    await page.evaluate(s => localStorage.setItem('ledgerApp.v1', JSON.stringify(s)), seed);
    await page.reload();
    await waitReady();

    // 1) 超支提示：不能出现负百分比，文案叫结余不是预算
    await page.evaluate(() => document.querySelector('.page-tab[data-v="ledger"]').click());
    await page.waitForTimeout(400);
    const tip = await page.evaluate(() => document.querySelector('#tip-card').textContent);
    ok('超支提示条无负百分比且文案为结余', tip.includes('本期已超支') && tip.includes('60.00') && !tip.includes('-') && !tip.includes('预算'), tip.trim());

    // 2) 转账流水点开是只读说明，不提供编辑/删除/复制
    await page.click('.flow-item[data-id="r3"]');
    await page.waitForSelector('#tr-close');
    const trModal = await page.evaluate(() => ({ title: document.querySelector('.modal h2').textContent, hasSave: !!document.querySelector('#m-save'), hasDel: !!document.querySelector('#m-del'), hasDup: !!document.querySelector('#m-dup') }));
    ok('转账流水只读，不能编辑/删除/复制', trModal.title === '储蓄罐转账' && !trModal.hasSave && !trModal.hasDel && !trModal.hasDup, JSON.stringify(trModal));
    await page.click('#tr-close');
    await page.waitForTimeout(250);
    ok('转账记录与储蓄罐余额仍在', (await ls()).records.some(r => r.id === 'r3') && (await ls()).piggy.total === 10);

    // 3) 从聊天明细卡编辑金额后，聊天气泡立即刷新
    await page.evaluate(() => document.querySelector('.page-tab[data-v="chat"]').click());
    await page.waitForTimeout(350);
    await page.fill('#chat-input', '午饭 20');
    await page.click('#btn-send');
    await page.waitForFunction(() => document.querySelectorAll('#chat-list .rec-card').length >= 1, { timeout: 5000 });
    await page.locator('#chat-list .rec-card').last().click();
    await page.waitForSelector('#m-save');
    await page.fill('#m-amount', '25');
    await page.click('#m-save');
    await page.waitForFunction(() => [...document.querySelectorAll('#chat-list .rec-card .rc-amt')].some(e => e.textContent.includes('25.00')), { timeout: 5000 });
    const amounts = await page.evaluate(() => [...document.querySelectorAll('#chat-list .rec-card .rc-amt')].map(e => e.textContent.trim()));
    ok('聊天明细卡编辑后立即显示新金额', amounts.some(a => a.includes('25.00')) && !amounts.some(a => a.includes('20.00')), JSON.stringify(amounts));

    // 4) 编辑子账本可以真正换大类，旧分类流水解除挂靠，新分类流水归入
    await page.evaluate(() => document.querySelector('.page-tab[data-v="ledger"]').click());
    await page.waitForTimeout(350);
    await page.click('.subledger-card[data-ledger="l1"]');
    await page.waitForSelector('#l-save');
    await page.click('#l-cats .quick-cat[data-cat="transport"]');
    await page.fill('#l-budget', '200');
    await page.click('#l-save');
    await page.waitForTimeout(350);
    let s = await ls();
    const oldRec = s.records.find(r => r.id === 'r2');
    ok('子账本换大类保存生效、旧分类流水解除挂靠', s.ledgers[0].categoryId === 'transport' && s.ledgers[0].budget === 200 && oldRec.ledgerId === null, JSON.stringify({ ledger: s.ledgers[0], oldRec }));
    await page.evaluate(() => document.querySelector('.page-tab[data-v="chat"]').click());
    await page.waitForTimeout(300);
    await page.fill('#chat-input', '打车 30');
    await page.click('#btn-send');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('ledgerApp.v1')).records.some(r => r.note === '打车'), { timeout: 5000 });
    s = await ls();
    const taxi = s.records.find(r => r.note === '打车');
    ok('新分类流水归入换类后的子账本', taxi.categoryId === 'transport' && taxi.ledgerId === 'l1', JSON.stringify(taxi));

    // 5) JSON 备份不含 API Key，本机 Key 保留；设置页文案同步
    await page.evaluate(() => document.querySelector('.page-tab[data-v="settings"]').click());
    await page.waitForTimeout(400);
    const exportLabel = await page.evaluate(() => [...document.querySelectorAll('#settings-scroll .set-row span')].map(e => e.textContent).find(t => t.includes('导出备份')) || '');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#s-export')]);
    const backupPath = path.join(SHOTS, 'fixes-backup.json');
    await download.saveAs(backupPath);
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    const localKey = await page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')).settings.ai.apiKey);
    ok('JSON 备份剔除 API Key、本机 Key 不变、文案已说明', backup.settings.ai.apiKey === '' && localKey === 'sk-secret' && exportLabel.includes('不含 API Key'), JSON.stringify({ exported: backup.settings.ai.apiKey, localKey, exportLabel }));

    // 6) 缺 settings.ai 的旧备份：导入后不崩，AI 默认补全，本机 Key 保留
    const oldPath = path.join(SHOTS, 'fixes-old-backup.json');
    fs.writeFileSync(oldPath, JSON.stringify({
      settings: { theme: 'mint', resetDay: 1, cycleAnchor: null, initialBalance: 0 },
      records: [{ id: 'imp1', type: 'expense', amount: 12, categoryId: 'dining', ledgerId: null, note: '导入午饭', date: '2026-12-12', createdAt: 1, incomeCat: null }],
      ledgers: [], learned: {}, catKeywords: {}, customCats: [], piggy: { total: 0, settled: {}, logs: [] }, chat: []
    }));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#s-import')]);
    await chooser.setFiles(oldPath);
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('导入成功'), { timeout: 5000 });
    s = await ls();
    ok('缺 ai 的旧备份导入成功、默认值补全且保留本机 Key', s.settings.theme === 'mint' && s.settings.ai && s.settings.ai.enabled === false && s.settings.ai.apiKey === 'sk-secret' && s.records.length === 1 && s.records[0].id === 'imp1', JSON.stringify({ settings: s.settings.ai, records: s.records.length }));
    ok('导入后设置页正常渲染', await page.locator('#s-ai-url').count() === 1);

    // 7) 减少动态效果：CSS 动画停用，小猪静态帧仍可绘制
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.querySelector('.page-tab[data-v="piggy"]').click());
    await page.waitForTimeout(500);
    const rm = await page.evaluate(() => { const el = document.querySelector('.piggy-img'); return el ? { anim: getComputedStyle(el).animationName, w: el.width, h: el.height } : null; });
    ok('prefers-reduced-motion 下小猪动画停用且画布存在', rm && rm.anim === 'none' && rm.w === 384 && rm.h === 384, JSON.stringify(rm));

    ok('全程无页面 JS 异常', pageErrors.length === 0, pageErrors.join('; '));
  } catch (e) {
    ok('走查流程异常中断', false, e.message);
  }
  await browser.close();
  const passed = results.filter(r => r.pass).length;
  console.log(`\n===== 汇总: ${passed}/${results.length} 通过 =====`);
  process.exit(passed === results.length ? 0 : 1);
})();
