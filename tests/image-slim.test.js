const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadBoot, SRC_DIR } = require('./helpers');

const readSrc = f => fs.readFileSync(path.join(SRC_DIR, f), 'utf8');

function loadImageModules() {
  const h = loadBoot();
  h.sandbox.WeakMap = WeakMap;
  for (const f of ['00a-imagedb.js', '01-cycle.js', '02-sum.js', '08-chat.js']) vm.runInContext(readSrc(f), h.sandbox);
  return h;
}

test('聊天图片压缩：最长边限制为 800、保持比例且不放大小图', () => {
  const h = loadImageModules();
  const target = vm.runInContext('chatImageTargetSize', h.sandbox);
  const size = (w, h, m) => { const r = target(w, h, m); return [r.width, r.height]; };
  assert.equal(vm.runInContext('CHAT_IMAGE_MAX_SIDE', h.sandbox), 800);
  assert.deepEqual(size(1600, 1200), [800, 600]);
  assert.deepEqual(size(400, 300), [400, 300]);
  assert.deepEqual(size(100, 2000), [40, 800]);
  assert.deepEqual(size(1, 5000), [1, 800]);
  assert.deepEqual(size(1600, 1200, 400), [400, 300]);
});

test('聊天图片编码：优先 WebP，不支持时回退 JPEG；图片内存缓存上限调低', () => {
  const h = loadImageModules();
  const encode = vm.runInContext('encodeChatImage', h.sandbox);
  const webpCanvas = { calls: [], toDataURL(type, q) { this.calls.push([type, q]); return type === 'image/webp' ? 'data:image/webp;base64,AAAA' : 'data:image/png;base64,BBBB'; } };
  assert.equal(encode(webpCanvas), 'data:image/webp;base64,AAAA');
  assert.deepEqual(webpCanvas.calls, [['image/webp', 0.72]]);
  const jpegCanvas = { calls: [], toDataURL(type, q) { this.calls.push([type, q]); return type === 'image/webp' ? 'data:image/png;base64,CCCC' : 'data:image/jpeg;base64,DDDD'; } };
  assert.equal(encode(jpegCanvas), 'data:image/jpeg;base64,DDDD');
  assert.deepEqual(jpegCanvas.calls, [['image/webp', 0.72], ['image/jpeg', 0.72]]);
  assert.equal(vm.runInContext('IMAGE_CACHE_MAX_CHARS', h.sandbox), 8 * 1024 * 1024);
});
