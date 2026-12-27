// 把生图模型生成的「图标合集」切成单个透明底图标
// 用法：node tools/slice-cat-icons.js <合集图路径> [列数=6] [行数=3]
// 输出：app/cat-icons/<名字>.webp（192×192，透明底）；加 --preview 额外生成一张预览图
// 合集图按从左到右、从上到下的顺序对应 NAMES，顺序变了就改 NAMES
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const NAMES = ['house', 'sofa', 'phone', 'tshirt', 'lipstick', 'laptop', 'calendar', 'bottle', 'paw', 'dumbbell', 'car', 'suitcase', 'shield', 'coins', 'receipt', 'parcel', 'basket', 'dots'];
// 只有这些图标带“被围住的底板镂空”（行李箱提手、购物篮提手内侧）；其余图标里浅色的屏幕、纸面是图标本体，不能抠
const HOLLOW = ['suitcase', 'basket'];
const OUT = path.join(__dirname, '..', 'app', 'cat-icons');
const SIZE = 192;

const dist = (buf, i, c) => Math.hypot(buf[i] - c[0], buf[i + 1] - c[1], buf[i + 2] - c[2]);
const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
function medianColor(buf, idxs) {
  return [0, 1, 2].map(ch => median(idxs.map(i => buf[i * 4 + ch])));
}

// 一个格子：找出底板（米色圆角方块 + 白色间隙），抠掉，只留图标本体
function cutout(buf, w, h, hollow, log) {
  const N = w * h;
  // 底板色 = 外圈像素的众数；间隙色 = 四角
  const bins = new Map();
  const frame = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x < 22 || y < 22 || x >= w - 22 || y >= h - 22) frame.push(y * w + x);
  }
  for (const p of frame) {
    const k = `${buf[p * 4] >> 3},${buf[p * 4 + 1] >> 3},${buf[p * 4 + 2] >> 3}`;
    const b = bins.get(k) || { n: 0, idx: [] }; b.n++; if (b.idx.length < 400) b.idx.push(p); bins.set(k, b);
  }
  const top = [...bins.values()].sort((a, b) => b.n - a.n)[0];
  const tile = medianColor(buf, top.idx);
  const corners = [];
  for (const [cx, cy] of [[1, 1], [w - 2, 1], [1, h - 2], [w - 2, h - 2]]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) corners.push((cy + dy) * w + cx + dx);
  const white = medianColor(buf, corners);
  const T_TILE = 26, T_WHITE = 18;
  // 背景候选：贴近底板色或间隙色
  const cand = new Uint8Array(N);
  for (let p = 0; p < N; p++) cand[p] = (dist(buf, p * 4, tile) < T_TILE || dist(buf, p * 4, white) < T_WHITE) ? 1 : 0;
  // 连通域：碰到边界的一定是底板；被图标围住的（提手内侧这类镂空）面积够大且颜色够贴近底板也算
  const label = new Int32Array(N).fill(-1);
  const comps = [];
  const stack = [];
  for (let s = 0; s < N; s++) {
    if (!cand[s] || label[s] >= 0) continue;
    const id = comps.length;
    const comp = { n: 0, border: false, sum: 0 };
    stack.push(s); label[s] = id;
    while (stack.length) {
      const p = stack.pop(); comp.n++;
      comp.sum += dist(buf, p * 4, tile);
      const x = p % w, y = (p / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) comp.border = true;
      if (x > 0 && cand[p - 1] && label[p - 1] < 0) { label[p - 1] = id; stack.push(p - 1); }
      if (x < w - 1 && cand[p + 1] && label[p + 1] < 0) { label[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && cand[p - w] && label[p - w] < 0) { label[p - w] = id; stack.push(p - w); }
      if (y < h - 1 && cand[p + w] && label[p + w] < 0) { label[p + w] = id; stack.push(p + w); }
    }
    comp.mean = comp.sum / comp.n;
    comps.push(comp);
  }
  const isBg = new Uint8Array(N);
  let holes = 0;
  for (let p = 0; p < N; p++) {
    if (label[p] < 0) continue;
    const c = comps[label[p]];
    if (c.border || (hollow && c.n >= 60 && c.mean < 9)) { isBg[p] = 1; if (!c.border) holes++; }
  }
  // 边缘一圈做腐蚀再羽化，去掉图标与底板混色留下的米色描边
  const alpha = new Uint8Array(N);
  for (let p = 0; p < N; p++) alpha[p] = isBg[p] ? 0 : 255;
  const eroded = Uint8Array.from(alpha);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (!alpha[p]) continue;
    if ((x > 0 && !alpha[p - 1]) || (x < w - 1 && !alpha[p + 1]) || (y > 0 && !alpha[p - w]) || (y < h - 1 && !alpha[p + w])) eroded[p] = 0;
  }
  const soft = Uint8Array.from(eroded);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x;
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += eroded[p + dy * w + dx];
    if (sum < 255 * 9 && sum > 0) soft[p] = Math.round(sum / 9);
    else if (sum === 0) soft[p] = 0;
  }
  // 透明处把 RGB 也清掉，避免缩放时渗色
  const out = Buffer.alloc(N * 4);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let p = 0; p < N; p++) {
    const a = soft[p];
    out[p * 4] = buf[p * 4]; out[p * 4 + 1] = buf[p * 4 + 1]; out[p * 4 + 2] = buf[p * 4 + 2]; out[p * 4 + 3] = a;
    if (a > 24) { const x = p % w, y = (p / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (log) Object.assign(log, { tile, white, holes, bbox: [x0, y0, x1, y1] });
  return { rgba: out, w, h, bbox: [x0, y0, x1, y1] };
}

(async () => {
  const src = process.argv[2];
  if (!src) { console.error('用法：node tools/slice-cat-icons.js <合集图路径> [列数] [行数]'); process.exit(1); }
  const cols = +(process.argv[3] || 6), rows = +(process.argv[4] || 3);
  if (cols * rows !== NAMES.length) { console.error(`格子数 ${cols * rows} 与图标数 ${NAMES.length} 不一致`); process.exit(1); }
  fs.mkdirSync(OUT, { recursive: true });
  const meta = await sharp(src).metadata();
  const cw = Math.floor(meta.width / cols), ch = Math.floor(meta.height / rows);
  const previews = [];
  let total = 0;
  for (let i = 0; i < NAMES.length; i++) {
    const left = (i % cols) * cw, top = Math.floor(i / cols) * ch;
    const raw = await sharp(src).extract({ left, top, width: cw, height: ch }).ensureAlpha().raw().toBuffer();
    const info = {};
    const cut = cutout(raw, cw, ch, HOLLOW.includes(NAMES[i]), info);
    // 裁到图标本体，四边留同样的余量后居中成正方形
    const [x0, y0, x1, y1] = cut.bbox;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const side = Math.round(Math.max(bw, bh) * 1.06);
    const padL = Math.round((side - bw) / 2), padT = Math.round((side - bh) / 2);
    const png = await sharp(cut.rgba, { raw: { width: cw, height: ch, channels: 4 } })
      .extract({ left: x0, top: y0, width: bw, height: bh })
      .extend({ top: padT, bottom: side - bh - padT, left: padL, right: side - bw - padL, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel: 'lanczos3' })
      .webp({ quality: 90, alphaQuality: 100, effort: 6 }).toBuffer();
    fs.writeFileSync(path.join(OUT, NAMES[i] + '.webp'), png);
    total += png.length;
    console.log(`${NAMES[i].padEnd(9)} ${String(png.length).padStart(6)} B  本体 ${bw}x${bh}  镂空 ${info.holes}`);
    previews.push(png);
  }
  console.log(`共 ${NAMES.length} 个图标，${(total / 1024).toFixed(1)} KB -> ${OUT}`);
  if (process.argv.includes('--preview')) {
    // 预览：上排浅色主题底、下排深色主题底，图标按 App 里的样子放在浅黄圆底上
    const cell = 120, W = cols * cell, H = rows * 2 * cell + 8;
    const bg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${rows * cell}" fill="#F6F6F6"/><rect y="${rows * cell + 8}" width="${W}" height="${rows * cell}" fill="#16181C"/>` +
      Array.from({ length: cols * rows * 2 }, (_, k) => { const c = k % cols, r = Math.floor(k / cols); return `<circle cx="${c * cell + cell / 2}" cy="${r * cell + cell / 2 + (r >= rows ? 8 : 0)}" r="46" fill="${r < rows ? '#FDF6DC' : '#2A2D33'}"/>`; }).join('') + '</svg>');
    const small = await Promise.all(previews.map(png => sharp(png).resize(88, 88).png().toBuffer()));
    const layers = small.map((png, i) => ({ input: png, left: (i % cols) * cell + 16, top: Math.floor(i / cols) * cell + 16 }))
      .concat(small.map((png, i) => ({ input: png, left: (i % cols) * cell + 16, top: (rows + Math.floor(i / cols)) * cell + 8 + 16 })));
    const prev = path.join(__dirname, '..', 'cat-icons-preview.png');
    await sharp(bg).composite(layers).png().toFile(prev);
    console.log('预览图：' + prev);
  }
})();
