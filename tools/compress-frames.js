// 176 帧 PNG → WebP（保留透明通道），原 PNG 移到项目备份目录，不进安装包
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const root = path.join(__dirname, '..');
const dir = path.join(root, 'app', 'piggy-frames');
const backup = path.join(root, 'assets-backup', 'piggy-frames-png');
fs.mkdirSync(backup, { recursive: true });

(async () => {
  let before = 0, after = 0;
  for (let i = 0; i < 176; i++) {
    const name = 'f' + String(i).padStart(3, '0');
    const src = path.join(dir, name + '.png');
    const dst = path.join(dir, name + '.webp');
    before += fs.statSync(src).size;
    await sharp(src).webp({ quality: 88, alphaQuality: 95, effort: 5 }).toFile(dst);
    after += fs.statSync(dst).size;
    fs.renameSync(src, path.join(backup, name + '.png'));
  }
  console.log(`PNG ${(before / 1048576).toFixed(2)}MB -> WebP ${(after / 1048576).toFixed(2)}MB，原图已备份到 assets-backup`);
})();
