// 把 app/app.js 按「// ---------- 区块 ----------」切分到 app/src/，保持原顺序，不改任何逻辑
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app', 'app.js'), 'utf8');

const head = src.match(/^\(function \(\) \{\s*\n/m);
const tail = src.match(/\}\)\(\);\s*$/);
if (!head || !tail) throw new Error('IIFE 首尾未识别');
const pre = src.slice(0, head.index);
let body = src.slice(head.index + head[0].length, tail.index);

// 按区块标题切分；首个区块可能带文件头注释
const parts = body.split(/\n  \/\/ ---------- (.+?) ----------\n/);
// parts = [前言, 标题1, 内容1, 标题2, 内容2, ...]
const names = {
  '状态': '01-state', '周期': '02-cycle', '汇总': '03-sum', '储蓄罐：每期结束自动结转净结余（正存负扣）': '04-piggy-settle',
  '储蓄罐独立页': '05-piggy-view', '聊天': '06-chat', '账本': '07-ledger', '统计': '08-stats',
  '设置': '09-settings', 'AI': '10-ai', '弹层': '11-modal', '备份': '12-backup', '手势': '13-gesture'
};
const outDir = path.join(root, 'app', 'src');
fs.mkdirSync(outDir, { recursive: true });

let idx = 0;
const write = (name, content) => {
  const file = path.join(outDir, name + '.js');
  fs.writeFileSync(file, content.replace(/^\n+/, '').replace(/\s+$/, '') + '\n');
  console.log(name + '.js', content.split('\n').length, '行');
};
if (parts[0].trim()) write('00-boot', pre + parts[0]);
for (let i = 1; i < parts.length; i += 2) {
  const title = parts[i], content = parts[i + 1] || '';
  let name = names[title];
  if (!name) name = 'block-' + String(++idx).padStart(2, '0');
  // 标题注释保留在模块顶部
  write(name, '  // ---------- ' + title + ' ----------\n' + content);
}
console.log('拆分完成，共', fs.readdirSync(outDir).length, '个模块');
