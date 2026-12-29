// 生成 iOS 单文件版：所有 CSS/JS/176 帧小猪内联进一个 HTML，可离线、可添加主屏幕
// 用法：node tools/build-ios.js [输出文件路径]（默认输出到项目 dist/记账-iOS版.html）
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const appDir = path.join(root, 'app');

const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
let html = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');

// 内联样式
const css = fs.readFileSync(path.join(appDir, 'style.css'), 'utf8');
html = html.replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + css + '\n</style>');

// 帧数据（base64 data URL）
const frames = [];
for (let i = 0; i < 176; i++) {
  const p = path.join(appDir, 'piggy-frames', 'f' + String(i).padStart(3, '0') + '.webp');
  frames.push('data:image/webp;base64,' + fs.readFileSync(p).toString('base64'));
}
const framesJs = 'window.PIGGY_FRAMES=' + JSON.stringify(frames) + ';';

// 内联脚本（帧数据在 app.js 之前）
const inline = (src) => {
  const js = fs.readFileSync(path.join(appDir, src), 'utf8');
  const extra = src === 'app.js' ? '<script>' + framesJs + '</script>\n' : '';
  return extra + '<script>\n' + esc(js) + '\n</script>';
};
for (const src of ['icons.js', 'keywords.js', 'parser.js', 'version.js', 'app.js']) {
  html = html.replace('<script src="' + src + '"></script>', () => inline(src));
}

if (/src="(icons|keywords|parser|version|app)\.js"|href="style\.css"/.test(html)) {
  throw new Error('有资源未内联成功');
}

const out = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'dist', '记账-iOS版.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log('iOS 单文件版已生成:', out);
console.log('大小:', (Buffer.byteLength(html) / 1024 / 1024).toFixed(2), 'MB');
