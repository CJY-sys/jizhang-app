// 独立自检服务（8124，localStorage 与正式预览隔离）
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', 'app');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp' };
http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); res.end('400'); return; }
  if (p === '/') p = '/index.html';
  const f = path.resolve(root, '.' + (p.startsWith('/') ? p : '/' + p));
  if (f !== root && !f.startsWith(root + path.sep)) { res.writeHead(403); res.end('403'); return; }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); res.end('404'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' });
    res.end(d);
  });
}).listen(8124, '127.0.0.1');
