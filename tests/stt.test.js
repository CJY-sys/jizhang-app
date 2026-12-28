const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadBoot, SRC_DIR } = require('./helpers');

const readSrc = f => fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

function loadStt() {
  const h = loadBoot();
  h.sandbox.FormData = class {
    constructor() { this.entries = []; }
    append(k, v, filename) { this.entries.push({ key: k, value: v, filename }); }
  };
  h.sandbox.Blob = class {
    constructor(parts, opts) { this.parts = parts; this.type = (opts && opts.type) || ''; this.size = parts.reduce((n, p) => n + ((p && p.size) || 0), 0); }
  };
  vm.runInContext(readSrc('11a-stt.js'), h.sandbox);
  const get = expr => vm.runInContext(expr, h.sandbox);
  return { h, get };
}

test('STT 配置校验与 Endpoint 推导：缺地址/Key/模型给出中文提示，兼容 Base URL 与完整 Endpoint', () => {
  const { get } = loadStt();
  const val = get('sttValidateConfig');
  assert.equal(val({ baseUrl: '', apiKey: '', model: '' }).code, 'no_url');
  assert.ok(val({ baseUrl: '', apiKey: '', model: '' }).message.includes('STT'));
  assert.equal(val({ baseUrl: 'ftp://x', apiKey: 'k', model: 'm' }).code, 'bad_url');
  assert.equal(val({ baseUrl: 'https://x', apiKey: '', model: 'm' }).code, 'no_key');
  assert.equal(val({ baseUrl: 'https://x', apiKey: 'k', model: '' }).code, 'no_model');
  assert.equal(val({ baseUrl: 'https://x', apiKey: 'k', model: 'm' }).ok, true);
  const ep = get('sttEndpoint');
  assert.equal(ep('https://api.openai.com'), 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(ep('https://api.openai.com/v1/'), 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(ep('https://api.openai.com/v1/audio/transcriptions'), 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(ep('https://api.openai.com/v1/audio/transcriptions/'), 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(ep('https://dashscope.aliyuncs.com/compatible-mode/v1'), 'https://dashscope.aliyuncs.com/compatible-mode/v1/audio/transcriptions');
  const cfg = get('sttConfig');
  assert.deepEqual(plain(cfg({ stt: { baseUrl: ' https://api.x/v1 ', apiKey: ' k ', model: ' m ', language: ' en ' } })), { baseUrl: 'https://api.x/v1', apiKey: 'k', model: 'm', language: 'en' });
  assert.equal(cfg({ stt: { baseUrl: 'https://x', apiKey: 'k', model: 'm', language: '' } }).language, '');
  assert.equal(cfg({ stt: { baseUrl: 'https://x', apiKey: 'k', model: 'm' } }).language, 'zh');
});

test('STT 旧数据兼容：normalize 补齐默认 stt 配置且保留已填字段', () => {
  const h = loadBoot();
  const old = { settings: { ai: { enabled: false, baseUrl: '', apiKey: '', model: '' } }, records: [], chat: [] };
  const before = JSON.parse(JSON.stringify(old));
  const { state } = h.normalize(old);
  assert.deepEqual(plain(state.settings.stt), { baseUrl: '', model: '', apiKey: '', language: 'zh' });
  assert.equal('stt' in before.settings, false);
  const withStt = { settings: { stt: { baseUrl: 'https://stt.example/v1', apiKey: 'k', model: 'whisper-1', language: '' } }, records: [], chat: [] };
  const { state: s2 } = h.normalize(withStt);
  assert.equal(s2.settings.stt.baseUrl, 'https://stt.example/v1');
  assert.equal(s2.settings.stt.apiKey, 'k');
  assert.equal(s2.settings.stt.model, 'whisper-1');
  assert.equal(s2.settings.stt.language, '');
});

test('STT 请求构造：OpenAI 风格 multipart（file + model [+ language]）与 Authorization 头', () => {
  const { h, get } = loadStt();
  const blob = new h.sandbox.Blob([{ size: 1234 }], { type: 'audio/webm' });
  const cfg = { baseUrl: 'https://api.example.com/v1', model: 'whisper-1', apiKey: 'secret-key', language: 'zh' };
  const req = get('sttBuildRequest')(cfg, blob, 'speech.webm', 'sig');
  assert.equal(req.url, 'https://api.example.com/v1/audio/transcriptions');
  assert.equal(req.method, 'POST');
  assert.equal(req.headers.Authorization, 'Bearer secret-key');
  assert.equal(req.signal, 'sig');
  assert.equal(req.url.includes('secret-key'), false);
  const entries = req.body.entries;
  assert.equal(entries.length, 3);
  assert.equal(entries[0].key, 'file');
  assert.equal(entries[0].value, blob);
  assert.equal(entries[0].filename, 'speech.webm');
  assert.equal(entries[1].key, 'model');
  assert.equal(entries[1].value, 'whisper-1');
  assert.equal(entries[2].key, 'language');
  assert.equal(entries[2].value, 'zh');
  // 不填 language 就不传
  const req2 = get('sttBuildRequest')({ baseUrl: 'https://api.example.com/v1/audio/transcriptions', model: 'm', apiKey: 'k', language: '' }, blob, 'speech.webm');
  assert.equal(req2.body.entries.length, 2);
  assert.equal(req2.body.entries.some(e => e.key === 'language'), false);
  assert.equal(req2.url, 'https://api.example.com/v1/audio/transcriptions');
  // 文件扩展名映射
  const fn = get('sttFileNameForMime');
  assert.equal(fn('audio/webm;codecs=opus'), 'speech.webm');
  assert.equal(fn('audio/mp4'), 'speech.m4a');
  assert.equal(fn('audio/ogg;codecs=opus'), 'speech.ogg');
  assert.equal(fn('audio/wav'), 'speech.wav');
  assert.equal(fn('audio/mpeg'), 'speech.mp3');
  assert.equal(fn(''), 'speech.webm');
});

test('STT 响应解析：JSON.text / 嵌套 data.text / text/plain；空结果与异常格式中文提示', () => {
  const { get } = loadStt();
  const parse = get('sttParseResponse');
  assert.deepEqual(plain(parse('{"text":" 午饭 15 "}', 'application/json')), { ok: true, text: '午饭 15' });
  assert.deepEqual(plain(parse('{"data":{"text":"打车 18.5"}}', 'application/json; charset=utf-8')), { ok: true, text: '打车 18.5' });
  assert.deepEqual(plain(parse('{"transcript":"工资 8000"}', 'application/json')), { ok: true, text: '工资 8000' });
  assert.deepEqual(plain(parse('  水果 20  ', 'text/plain')), { ok: true, text: '水果 20' });
  assert.equal(parse('{"text":""}', 'application/json').ok, false);
  assert.equal(parse('{"text":""}', 'application/json').code, 'empty');
  assert.equal(parse('not json', 'application/json').code, 'bad_response');
  assert.equal(parse('<html>error</html>', 'text/html').code, 'bad_response');
  assert.equal(parse('', 'application/json').code, 'empty_response');
  assert.equal(parse('   ', 'text/plain').code, 'empty_response');
});

test('STT 时长/大小限制与错误/麦克风提示：中文、不泄露 Key', () => {
  const { get } = loadStt();
  const lim = get('sttCheckLimits');
  assert.equal(lim(59000, 1024).ok, true);
  assert.equal(lim(60001, 1024).code, 'too_long');
  assert.equal(lim(60001, 1024).message.includes('60'), true);
  assert.equal(lim(1000, 5 * 1024 * 1024 + 1).code, 'too_large');
  assert.equal(lim(1000, 5 * 1024 * 1024).ok, true);
  const err = get('sttErrText');
  assert.ok(err({ httpStatus: 401 }).includes('Key'));
  assert.ok(err({ httpStatus: 403 }).includes('Key'));
  assert.ok(err({ httpStatus: 404 }).includes('404'));
  assert.ok(err({ httpStatus: 413 }).includes('过大'));
  assert.ok(err({ httpStatus: 429 }).includes('频繁'));
  assert.ok(err({ httpStatus: 500 }).includes('500'));
  assert.ok(err({ httpStatus: 418 }).includes('418'));
  assert.ok(err({ name: 'AbortError' }).includes('超时'));
  assert.ok(err({ name: 'TypeError' }).includes('网络'));
  assert.equal(err({ sttMessage: '没有识别到语音内容' }), '没有识别到语音内容');
  const mic = get('sttMicErrorMessage');
  assert.ok(mic('NotAllowedError').includes('权限'));
  assert.ok(mic('PermissionDeniedError').includes('权限'));
  assert.ok(mic('NotFoundError').includes('麦克风'));
  assert.ok(mic('NotReadableError').includes('占用'));
  assert.ok(mic('UnknownThing').includes('无法访问麦克风'));
});

test('STT 状态机：idle/requesting/recording/transcribing 事件迁移与按钮动作', () => {
  const { get } = loadStt();
  const tr = get('sttTransition');
  const act = get('sttNextAction');
  assert.equal(act('idle'), 'start');
  assert.equal(act('requesting'), 'none');
  assert.equal(act('recording'), 'stop');
  assert.equal(act('transcribing'), 'cancel');
  assert.equal(tr('idle', 'start'), 'requesting');
  assert.equal(tr('idle', 'stop'), 'idle');
  assert.equal(tr('requesting', 'media_ready'), 'recording');
  assert.equal(tr('requesting', 'permission_denied'), 'idle');
  assert.equal(tr('requesting', 'media_error'), 'idle');
  assert.equal(tr('requesting', 'background'), 'idle');
  assert.equal(tr('recording', 'start'), 'recording');
  assert.equal(tr('recording', 'stop'), 'transcribing');
  assert.equal(tr('recording', 'background'), 'idle');
  assert.equal(tr('recording', 'cancel'), 'idle');
  assert.equal(tr('recording', 'error'), 'idle');
  assert.equal(tr('transcribing', 'start'), 'transcribing');
  assert.equal(tr('transcribing', 'result'), 'idle');
  assert.equal(tr('transcribing', 'error'), 'idle');
  assert.equal(tr('transcribing', 'timeout'), 'idle');
  assert.equal(tr('transcribing', 'cancel'), 'idle');
  assert.equal(tr('transcribing', 'background'), 'idle');
  assert.equal(tr('unknown', 'start'), 'idle');
});
