// P2-5 图片内存回归：聊天图片懒加载/离屏释放、小猪 176 帧按窗口加载
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const ok = (name, pass, detail) => { results.push({ name, pass: !!pass }); console.log((pass ? 'PASS' : 'FAIL') + ' | ' + name + (detail !== undefined ? ' | ' + detail : '')); };
const PNG_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  let piggyRequests = [];
  page.on('request', r => { if (r.url().includes('/piggy-frames/')) piggyRequests.push(r.url()); });
  const waitReady = () => page.waitForFunction('window.__APP_READY === true', { timeout: 15000 });
  try {
    await page.goto('http://127.0.0.1:8124/');
    await waitReady();

    // 1) 40 条带图聊天：初始只加载视口附近，不再一次性读 40 张
    const ids = Array.from({ length: 40 }, (_, i) => 'lazy' + i);
    await page.evaluate(async ({ ids, png }) => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('ledgerAppMedia', 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('images')) req.result.createObjectStore('images', { keyPath: 'id' }); };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('images', 'readwrite');
          const st = tx.objectStore('images');
          ids.forEach(id => st.put({ id, data: png }));
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
      });
      localStorage.setItem('ledgerApp.v1', JSON.stringify({
        settings: {}, records: [], piggy: { total: 0, settled: {}, logs: [] },
        chat: ids.map((id, i) => ({ id: 'm' + i, role: 'user', text: '图' + i, imageIds: [id] }))
      }));
    }, { ids, png: PNG_URL });
    await page.reload();
    await waitReady();
    await page.waitForTimeout(1200);
    const initial = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('#chat-list .msg-image')];
      return {
        total: imgs.length,
        loaded: imgs.filter(i => i.getAttribute('src')).length,
        lastLoaded: !!imgs[imgs.length - 1]?.getAttribute('src'),
        firstLoaded: !!imgs[0]?.getAttribute('src')
      };
    });
    ok('40 张聊天图片初始不全量加载', initial.total === 40 && initial.loaded > 0 && initial.loaded < 40 && initial.lastLoaded && !initial.firstLoaded, JSON.stringify(initial));
    await page.screenshot({ path: path.join(SHOTS, 'p2-5-chat-lazy.png') });

    // 2) 滚到顶部：最早图片按需加载，离屏图片释放 src
    await page.evaluate(() => { document.querySelector('#chat-list').scrollTop = 0; });
    await page.waitForTimeout(1800);
    const top = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('#chat-list .msg-image')];
      return {
        loaded: imgs.filter(i => i.getAttribute('src')).length,
        firstLoaded: !!imgs[0]?.getAttribute('src'),
        lastLoaded: !!imgs[imgs.length - 1]?.getAttribute('src')
      };
    });
    ok('滚到顶部后最早图片按需加载且离屏释放', top.firstLoaded && !top.lastLoaded && top.loaded > 0 && top.loaded < 40, JSON.stringify(top));

    // 3) 小猪 176 帧按窗口请求，不再一次请求全部
    piggyRequests = [];
    await page.evaluate(() => document.querySelector('.page-tab[data-v="piggy"]').click());
    await page.waitForTimeout(1200);
    const piggyDraw = await page.evaluate(() => {
      const c = document.querySelector('#piggy-canvas');
      if (!c) return false;
      const d = c.getContext('2d').getImageData(0, 0, 384, 384).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return n > 100;
    });
    const uniqueFrames = new Set(piggyRequests).size;
    ok('小猪帧按小窗口请求（远少于 176）', uniqueFrames >= 10 && uniqueFrames < 150, `requests=${piggyRequests.length} unique=${uniqueFrames}`);
    ok('小猪画布已正常绘制', piggyDraw);
    await page.screenshot({ path: path.join(SHOTS, 'p2-5-piggy-window.png') });

    // 4) 离开储蓄罐后释放帧，再回来仍可播放
    await page.evaluate(() => document.querySelector('.page-tab[data-v="chat"]').click());
    await page.waitForTimeout(900);
    await page.evaluate(() => document.querySelector('.page-tab[data-v="piggy"]').click());
    await page.waitForTimeout(600);
    const repaint = await page.evaluate(() => {
      const c = document.querySelector('#piggy-canvas');
      if (!c) return false;
      const d = c.getContext('2d').getImageData(0, 0, 384, 384).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return n > 100;
    });
    ok('离开再回到储蓄罐可重新绘制', repaint);
    ok('全程无页面 JS 异常', errors.length === 0, errors.join('; '));
  } catch (e) {
    ok('走查流程异常中断', false, e.message);
  }
  await browser.close();
  const passed = results.filter(r => r.pass).length;
  console.log(`\n===== 汇总: ${passed}/${results.length} 通过 =====`);
  process.exit(passed === results.length ? 0 : 1);
})();
