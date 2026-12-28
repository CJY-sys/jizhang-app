#!/usr/bin/env node
// 维护工具：把内置 STT 凭证编码成轻量混淆分段（Base64 + 分段 XOR），供 app/src/08a-stt-builtin.js 使用。
// 仅防 casual 浏览，不是强加密；前端包可被拆包是已知取舍。不要在命令行/日志/报告中回显明文。
// 用法：node tools/stt-protect.js <明文值>   （或通过环境变量 STT_VALUE 传入，避免 shell 历史留痕）
const KEY = [0x5A, 0x9C, 0x33, 0xE1, 0x7B, 0x42, 0xD4, 0x18];
function mask(i) { return KEY[i % KEY.length] ^ ((i * 7 + 0x2B) & 0xFF); }
function encode(value) {
  const s = String(value == null ? '' : value);
  const bytes = [];
  for (let i = 0; i < s.length; i++) bytes.push((s.charCodeAt(i) & 0xFF) ^ mask(i));
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 5) chunks.push(Buffer.from(bytes.slice(i, i + 5)).toString('base64'));
  return chunks;
}
function decode(chunks) {
  const list = Array.isArray(chunks) ? chunks : [];
  const bytes = [];
  for (const c of list) for (const b of Buffer.from(String(c || ''), 'base64')) bytes.push(b);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] ^ mask(i));
  return out;
}
if (require.main === module) {
  const val = process.argv[2] !== undefined ? process.argv[2] : (process.env.STT_VALUE || '');
  process.stdout.write(JSON.stringify(encode(val)) + '\n');
}
module.exports = { encode, decode };
