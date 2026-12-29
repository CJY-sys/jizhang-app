// 构建时把 app/src/ 各模块按文件名顺序拼回单文件 app/app.js（运行行为不变）
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'app', 'src');
const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.js')).sort();
// 统一成 LF，避免 Windows（core.autocrlf=true）下生成物 app.js 混入 CRLF 导致工作区变脏
const readModule = f => fs.readFileSync(path.join(srcDir, f), 'utf8').replace(/\r\n?/g, '\n');
const out = '(function () {\n' + files.map(readModule).join('\n') + '\n})();\n';
fs.writeFileSync(path.join(root, 'app', 'app.js'), out);
console.log('已拼接', files.length, '个模块 -> app.js（', out.split('\n').length, '行）');
