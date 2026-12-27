// 本机调试用截图接收器（默认不启动；显式加 --confirm 才监听 127.0.0.1）
// 用法：node tools/receiver.js --confirm [--port 8125]
// 只接受 POST /<安全文件名>.png，内容为 data:image/png;base64,...；写入 .review-tests/receiver/（已 gitignore）。
// 不监听外网、不设置通配 CORS、不覆盖已有文件、单次请求上限 10MB。
const http = require('http');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
if (!args.includes('--confirm')) {
  console.error('拒绝启动：这是本机调试辅助工具。确认需要接收截图时请运行：node tools/receiver.js --confirm [--port 8125]');
  process.exit(1);
}
const portArg = args.indexOf('--port');
const port = portArg >= 0 ? Number(args[portArg + 1]) : 8125;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('端口无效');
  process.exit(1);
}

const HOST = '127.0.0.1';
const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, '.review-tests', 'receiver');
const MAX_BYTES = 10 * 1024 * 1024;
fs.mkdirSync(OUT_DIR, { recursive: true });

const server = http.createServer((req, res) => {
  const reply = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); };
  if (req.method !== 'POST') { reply(405, 'method not allowed'); return; }
  let name;
  try { name = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, ''); } catch (e) { reply(400, 'bad path'); return; }
  if (!/^[A-Za-z0-9_-]{1,64}\.png$/.test(name)) { reply(400, 'bad filename'); return; }
  const chunks = [];
  let size = 0, aborted = false;
  req.on('data', c => {
    if (aborted) return;
    size += c.length;
    if (size > MAX_BYTES) { aborted = true; reply(413, 'payload too large'); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('error', () => { if (!aborted) { aborted = true; reply(400, 'read error'); } });
  req.on('end', () => {
    if (aborted) return;
    const m = Buffer.concat(chunks).toString('utf8').match(/^data:image\/png;base64,([A-Za-z0-9+/=\r\n]+)$/);
    if (!m) { reply(400, 'bad png data'); return; }
    const target = path.join(OUT_DIR, name);
    if (path.dirname(target) !== OUT_DIR) { reply(400, 'bad filename'); return; }
    try {
      if (fs.existsSync(target)) { reply(409, 'file exists'); return; }
      fs.writeFileSync(target, Buffer.from(m[1].replace(/\s+/g, ''), 'base64'), { flag: 'wx' });
      reply(200, 'ok: ' + path.relative(ROOT, target).replace(/\\/g, '/'));
    } catch (e) {
      reply(500, e && e.code === 'EEXIST' ? 'file exists' : 'write failed');
    }
  });
});
server.listen(port, HOST, () => console.log(`receiver listening on http://${HOST}:${port} -> ${path.relative(ROOT, OUT_DIR).replace(/\\/g, '/')}/`));
