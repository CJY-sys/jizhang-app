// 全功能实测：图片迁移 IndexedDB / 仅本次不保存 / 备份导入导出 / 清空 / 转账过滤
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + (detail !== undefined ? ' | ' + detail : '')); };
const PNG = path.join(SHOTS, 'test.png');
// 1x1 红色 PNG
fs.writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const PNG_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const aiRequests = [];
const mock = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'mock-vision' }] })); return; }
    const payload = JSON.parse(body || '{}');
    aiRequests.push(payload);
    const sys = payload.messages?.[0]?.content || '';
    const content = sys.includes('记账解析器')
      ? JSON.stringify({ items: [{ type: 'expense', amount: 15, category: '餐饮', date: '2026-12-22', note: '午饭' }] })
      : '这是模拟 AI 回答：图片已收到。';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
  });
});

(async () => {
  await new Promise(r => mock.listen(8399, '127.0.0.1', r));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('dialog', d => d.accept());
  page.on('pageerror', e => ok('页面 JS 无异常', false, e.message));
  const ls = () => page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')));
  const idbCount = () => page.evaluate(() => new Promise(res => {
    const r = indexedDB.open('ledgerAppMedia', 1);
    r.onsuccess = () => { const db = r.result; const q = db.transaction('images', 'readonly').objectStore('images').count(); q.onsuccess = () => { res(q.result); db.close(); }; };
    r.onerror = () => res(-1);
  }));
  const go = async (view) => { await page.evaluate(v => { if (v === 'chat') document.querySelector('.page-tab[data-v="chat"]').click(); else if (v === 'ledger') document.querySelector('.page-tab[data-v="ledger"]').click(); else if (v === 'piggy') document.querySelector('.page-tab[data-v="piggy"]').click(); else if (v === 'settings') document.querySelector('.page-tab[data-v="settings"]').click(); }, view); await page.waitForTimeout(450); };
  const lastUser = () => page.evaluate(() => { const c = JSON.parse(localStorage.getItem('ledgerApp.v1')).chat.filter(m => m.role === 'user').pop(); return { images: c.images, imageIds: c.imageIds, text: c.text }; });
  try {
    // ---------- 1. 旧格式数据自动迁移 ----------
    await page.goto('http://127.0.0.1:8124/');
    await page.waitForFunction('window.__APP_READY === true');
    await page.evaluate((url) => {
      const s = JSON.parse(localStorage.getItem('ledgerApp.v1'));
      s.chat.push({ id: 'old1', role: 'user', text: '旧版图片消息', images: [url] });
      localStorage.setItem('ledgerApp.v1', JSON.stringify(s));
    }, PNG_URL);
    await page.reload();
    await page.waitForFunction('window.__APP_READY === true');
    await page.waitForTimeout(300);
    const migrated = await page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')).chat.find(m => m.id === 'old1'));
    const cnt1 = await idbCount();
    ok('旧版 dataURL 消息自动迁移（消息只存 id）', migrated && !migrated.images && migrated.imageIds?.length === 1, JSON.stringify({ images: migrated.images, imageIds: migrated.imageIds }));
    ok('迁移后图片写入 IndexedDB', cnt1 === 1, 'count=' + cnt1);
    const imgShown = await page.evaluate(() => { const imgs = [...document.querySelectorAll('#chat-list .msg-image')]; return imgs.length && imgs.every(i => (i.getAttribute('src') || '').startsWith('data:image/')); });
    ok('迁移后聊天图片正常显示', imgShown);
    ok('localStorage 不再含图片 dataURL', !(await page.evaluate(() => localStorage.getItem('ledgerApp.v1'))).includes('base64'));

    // ---------- 2. 发图并保存 ----------
    await page.setInputFiles('#chat-image-input', PNG);
    await page.waitForSelector('.pending-image img');
    ok('附件预览出现“识别后不保存”开关', await page.locator('.no-save-toggle').count() === 1);
    await page.screenshot({ path: path.join(SHOTS, '7-chat-attachment-toggle.png') });
    await page.click('#btn-send');
    await page.waitForTimeout(500);
    const u2 = await lastUser();
    ok('新发图片保存为 id（不写 dataURL）', u2.imageIds?.length === 1 && !u2.images, JSON.stringify(u2));
    ok('IndexedDB 图片数 2', await idbCount() === 2);
    await page.waitForFunction(() => [...document.querySelectorAll('#chat-list .msg-image')].every(i => (i.getAttribute('src') || '').startsWith('data:image/')));

    // ---------- 3. 不保存 + 未开 AI：拦截并提示 ----------
    await page.setInputFiles('#chat-image-input', PNG);
    await page.waitForSelector('.pending-image img');
    await page.click('.no-save-toggle');
    ok('开关可切换为开启', await page.locator('.no-save-toggle.on').count() === 1);
    await page.click('#btn-send');
    await page.waitForTimeout(300);
    const toastText = await page.evaluate(() => document.querySelector('#toast').textContent);
    ok('未开 AI 时不保存模式被拦截并提示', toastText.includes('未开启 AI') && await page.locator('.pending-image').count() === 1, toastText);
    ok('拦截后未产生新消息', (await lastUser()).imageIds?.length === 1);

    // ---------- 4. 配置 mock AI ----------
    await go('settings');
    await page.evaluate(() => {
      const url = document.querySelector('#s-ai-url'); url.value = 'http://127.0.0.1:8399'; url.dispatchEvent(new Event('change'));
      const key = document.querySelector('#s-ai-key'); key.value = 'k'; key.dispatchEvent(new Event('change'));
      const on = document.querySelector('#s-ai-on'); on.value = '1'; on.dispatchEvent(new Event('change'));
      const m = document.querySelector('#s-ai-model'); m.value = 'mock-vision'; m.dispatchEvent(new Event('input'));
    });
    await go('chat');

    // ---------- 5. 不保存 + AI：图片只给 AI，不落库 ----------
    aiRequests.length = 0;
    await page.click('#btn-send');   // 图片仍在待发区，开关保持开启
    await page.waitForFunction(() => [...document.querySelectorAll('#chat-list .msg.bot .msg-text')].some(t => t.textContent.includes('模拟 AI 回答')), { timeout: 15000 });
    const req5 = aiRequests.pop();
    const userContent = req5.messages[1].content;
    const hasImg = Array.isArray(userContent) && userContent.some(p => p.type === 'image_url' && p.image_url.url.startsWith('data:image/'));
    ok('不保存模式：AI 收到了图片', hasImg);
    ok('不保存模式：图片未写入 IndexedDB', await idbCount() === 2, 'count=' + await idbCount());
    const u5 = await lastUser();
    ok('不保存模式：聊天消息不带图片', !u5.imageIds && !u5.images, JSON.stringify(u5));
    ok('发送后开关复位（默认保存）', await page.locator('.no-save-toggle').count() === 0);

    // ---------- 6. 开 AI + 保存：图片照常入库 ----------
    await page.setInputFiles('#chat-image-input', PNG);
    await page.waitForSelector('.pending-image img');
    await page.evaluate(() => { const i = document.querySelector('#chat-input'); i.value = '看看这个'; i.dispatchEvent(new Event('input')); });
    aiRequests.length = 0;
    await page.click('#btn-send');
    await page.waitForTimeout(1500);
    ok('保存模式：图片入库且消息带 id', (await lastUser()).imageIds?.length === 1 && await idbCount() === 3, 'count=' + await idbCount());

    // ---------- 7. 备份导出含图片 ----------
    await go('settings');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#s-export')]);
    const backupPath = path.join(SHOTS, 'backup.json');
    await download.saveAs(backupPath);
    const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    ok('导出备份含 media 图片', backup.media && Object.keys(backup.media).length === 3, 'media keys=' + Object.keys(backup.media || {}).length);

    // ---------- 8. 清空数据联动清图片 ----------
    await page.click('#s-clear');
    await page.waitForFunction(() => document.querySelector('#toast').textContent === '已清空', { timeout: 10000 });
    await page.waitForTimeout(300);
    ok('清空数据后 IndexedDB 图片清空', await idbCount() === 0, 'count=' + await idbCount());

    // ---------- 9. 导入备份恢复图片 ----------
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#s-import')]);
    await chooser.setFiles(backupPath);
    await page.waitForFunction(() => document.querySelector('#toast').textContent === '导入成功', { timeout: 15000 });
    await page.waitForTimeout(300);
    ok('导入备份后图片恢复到 IndexedDB', await idbCount() === 3, 'count=' + await idbCount());
    await go('chat');
    await page.waitForTimeout(300);
    ok('导入后聊天图片正常显示', await page.evaluate(() => document.querySelectorAll('#chat-list .msg-image[src^="data:image/"]').length >= 3));

    // ---------- 10. 储蓄罐转账标记 ----------
    await page.evaluate(() => { const i = document.querySelector('#chat-input'); i.value = '工资 1000'; i.dispatchEvent(new Event('input')); document.querySelector('#btn-send').click(); });
    await page.waitForTimeout(400);
    await page.evaluate(() => { const i = document.querySelector('#chat-input'); i.value = '午饭 15'; i.dispatchEvent(new Event('input')); document.querySelector('#btn-send').click(); });
    await page.waitForTimeout(400);
    await go('piggy');
    await page.click('#pg-in2');
    await page.waitForSelector('#pg-in-amt');
    await page.fill('#pg-in-amt', '10');
    await page.click('#pg-in-ok');
    await page.waitForTimeout(400);
    await page.click('#pg-out2');
    await page.waitForSelector('#pg-amt');
    await page.fill('#pg-amt', '5');
    await page.click('#pg-ok');
    await page.waitForTimeout(400);
    const tr = await page.evaluate(() => JSON.parse(localStorage.getItem('ledgerApp.v1')).records.filter(r => r.note.startsWith('储蓄罐')));
    ok('储蓄罐存入/取出流水带 transfer 标记', tr.length === 2 && tr.every(r => r.transfer === true), JSON.stringify(tr.map(r => [r.note, r.type, r.amount, r.transfer])));
    await go('ledger');
    ok('流水列表显示“储蓄罐转账”标签', await page.locator('.transfer-tag').count() >= 2, 'tag count=' + await page.locator('.transfer-tag').count());

    // ---------- 11. 统计页转账过滤 ----------
    await page.click('#btn-stats');
    await page.waitForTimeout(450);
    const readSum = () => page.evaluate(() => [...document.querySelectorAll('#stats-sum .cell')].map(c => c.querySelector('.v').textContent));
    const inc1 = await readSum();
    await page.click('#stats-transfer-toggle');
    await page.waitForTimeout(300);
    const inc0 = await readSum();
    const btnText = await page.textContent('#stats-transfer-toggle');
    // 含转账：支出 15+15+10=40，收入 1000+5=1005；排除后：支出 30，收入 1000
    ok('统计含转账（默认）', inc1[0] === '40.00' && inc1[1] === '1005.00', JSON.stringify(inc1));
    ok('排除转账后支出/收入还原为真实数字', inc0[0] === '30.00' && inc0[1] === '1000.00', JSON.stringify(inc0));
    ok('开关文案与状态', btnText.includes('不含储蓄罐转账') && await page.locator('#stats-transfer-toggle.on').count() === 1, btnText);
    ok('开关状态持久化到设置', (await ls()).settings.statsExcludeTransfer === true);
    await page.screenshot({ path: path.join(SHOTS, '8-stats-transfer-toggle.png') });

    // ---------- 12. 旧流水（无 transfer 字段）按备注识别 ----------
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('ledgerApp.v1'));
      s.records.forEach(r => delete r.transfer);
      localStorage.setItem('ledgerApp.v1', JSON.stringify(s));
    });
    await page.reload();
    await page.waitForFunction('window.__APP_READY === true');
    await page.waitForTimeout(400);
    await page.evaluate(() => document.querySelector('.page-tab[data-v="ledger"]').click());
    await page.waitForTimeout(450);
    await page.click('#btn-stats');
    await page.waitForTimeout(450);
    const incOld = await readSum();
    ok('旧流水（无 transfer 字段）排除后同样生效，且开关状态记忆', incOld[0] === '30.00' && incOld[1] === '1000.00', JSON.stringify(incOld));
  } catch (e) {
    ok('流程异常中断', false, e.message);
    try { await page.screenshot({ path: path.join(SHOTS, 'error-functional.png') }); } catch (_) { }
  } finally {
    await browser.close();
    mock.close();
  }
  const fails = results.filter(r => !r.pass);
  console.log('\n===== 汇总: ' + (results.length - fails.length) + '/' + results.length + ' 通过 =====');
  fs.writeFileSync(path.join(SHOTS, 'functional-results.json'), JSON.stringify(results, null, 2));
  process.exit(fails.length ? 1 : 0);
})();
