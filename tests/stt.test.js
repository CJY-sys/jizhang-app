const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { loadBoot, SRC_DIR, APP_DIR } = require('./helpers');

const readSrc = f => fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

function loadStt() {
  const h = loadBoot();
  h.sandbox.btoa = s => Buffer.from(String(s), 'binary').toString('base64');
  h.sandbox.atob = s => Buffer.from(String(s || ''), 'base64').toString('binary');
  h.sandbox.Uint8Array = Uint8Array;
  h.sandbox.ArrayBuffer = ArrayBuffer;
  h.sandbox.DataView = DataView;
  h.sandbox.crypto = { randomUUID: () => '00000000-0000-4000-8000-000000000000' };
  vm.runInContext(readSrc('08a-stt-builtin.js'), h.sandbox);
  vm.runInContext(readSrc('11a-stt.js'), h.sandbox);
  const get = expr => vm.runInContext(expr, h.sandbox);
  return { h, get };
}

test('内置 STT 配置：轻量混淆可还原、源码/app.js 不含明文、缺 AppKey 时通用不可用提示', () => {
  const { get } = loadStt();
  const enc = get('sttEncodeBuiltin');
  const dec = get('sttDecodeBuiltin');
  const sample = 'dummy-value-123_XYZ';
  const chunks = plain(enc(sample));
  assert.ok(Array.isArray(chunks) && chunks.length > 0);
  assert.equal(JSON.stringify(chunks).includes(sample), false);
  assert.equal(dec(chunks), sample);
  assert.equal(dec([]), '');
  const cfg = plain(get('sttBuiltinConfig')());
  assert.equal(cfg.provider, 'aliyun-nls');
  assert.equal(cfg.region, 'cn-shanghai');
  assert.ok(cfg.accessKeyId.length > 0);
  assert.ok(cfg.accessKeySecret.length > 0);
  assert.ok(cfg.tokenEndpoint.startsWith('https://'));
  assert.ok(cfg.recognizerEndpoint.endsWith('/stream/v1/asr'));
  assert.equal(cfg.format, 'wav');
  assert.equal(cfg.sampleRate, 16000);
  // 当前已内置 AK/SK/endpoint；AppKey 缺省为空（库主后续只需填 AppKey 分段）
  const missing = plain(get('sttBuiltinMissing')(cfg));
  assert.deepEqual(missing.filter(x => x !== 'appKey'), []);
  const vNow = plain(get('sttBuiltinValidate')(cfg));
  assert.equal(vNow.ok, missing.length === 0);
  assert.equal(vNow.message, vNow.ok ? 'ok' : '语音识别服务暂不可用，请稍后再试');
  assert.equal(/设置|填写|API Key|配置/.test(vNow.message), false);
  const vNoApp = plain(get('sttBuiltinValidate')(Object.assign({}, cfg, { appKey: '' })));
  assert.equal(vNoApp.ok, false);
  assert.equal(vNoApp.code, 'missing_appKey');
  assert.equal(vNoApp.message, '语音识别服务暂不可用，请稍后再试');
  const vOk = plain(get('sttBuiltinValidate')(Object.assign({}, cfg, { appKey: 'dummy-app-key' })));
  assert.equal(vOk.ok, true);
  assert.equal(vOk.code, 'ok');
  // 明文不得出现在内置模块源码与生成的 app.js 中
  const builtinSrc = fs.readFileSync(path.join(SRC_DIR, '08a-stt-builtin.js'), 'utf8');
  const appBundle = fs.readFileSync(path.join(APP_DIR, 'app.js'), 'utf8');
  for (const secret of [cfg.accessKeyId, cfg.accessKeySecret, cfg.appKey].filter(Boolean)) {
    assert.equal(builtinSrc.includes(secret), false, '内置源码不应含明文');
    assert.equal(appBundle.includes(secret), false, 'app.js 不应含明文');
  }
});

test('HMAC-SHA1 与阿里云 CreateToken POP 签名 URL 构造（与 Node crypto 对照）', () => {
  const { get } = loadStt();
  const hmac = get('sttHmacSha1Base64');
  const expected1 = crypto.createHmac('sha1', 'key').update('The quick brown fox jumps over the lazy dog').digest('base64');
  assert.equal(hmac('key', 'The quick brown fox jumps over the lazy dog'), expected1);
  const expected2 = crypto.createHmac('sha1', '密钥&').update('汉语测试 message').digest('base64');
  assert.equal(hmac('密钥&', '汉语测试 message'), expected2);
  assert.equal(hmac('', ''), crypto.createHmac('sha1', '').update('').digest('base64'));
  // 签名长度与 RFC 4648 base64 形态
  assert.match(expected1, /^[A-Za-z0-9+/]+=*$/);
  const pe = get('sttPercentEncode');
  assert.equal(pe('a b/c+d*e(f)'), 'a%20b%2Fc%2Bd%2Ae%28f%29');
  const canonical = get('sttCanonicalQuery')({ b: 'x y', a: '1/2' });
  assert.equal(canonical, 'a=1%2F2&b=x%20y');
  const cfg = { accessKeyId: 'TEST_AK_ID', accessKeySecret: 'TEST_AK_SECRET', region: 'cn-shanghai', tokenEndpoint: 'https://nls-meta.cn-shanghai.aliyuncs.com/' };
  const ts = '2026-12-28T12:00:00Z';
  const nonce = 'fixed-nonce-123';
  const url = get('sttBuildTokenUrl')(cfg, ts, nonce);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://nls-meta.cn-shanghai.aliyuncs.com/');
  assert.equal(u.searchParams.get('Action'), 'CreateToken');
  assert.equal(u.searchParams.get('Version'), '2019-02-28');
  assert.equal(u.searchParams.get('Format'), 'JSON');
  assert.equal(u.searchParams.get('RegionId'), 'cn-shanghai');
  assert.equal(u.searchParams.get('AccessKeyId'), 'TEST_AK_ID');
  assert.equal(u.searchParams.get('SignatureMethod'), 'HMAC-SHA1');
  assert.equal(u.searchParams.get('SignatureVersion'), '1.0');
  assert.equal(u.searchParams.get('Timestamp'), ts);
  assert.equal(u.searchParams.get('SignatureNonce'), nonce);
  assert.equal(url.includes('TEST_AK_SECRET'), false);
  const sig = u.searchParams.get('Signature');
  assert.ok(sig && sig.length > 10);
  // 独立重算 POP 签名
  const params = {};
  for (const [k, v] of u.searchParams) if (k !== 'Signature') params[k] = v;
  const canon = Object.keys(params).sort().map(k => pe(k) + '=' + pe(params[k])).join('&');
  const expectSig = crypto.createHmac('sha1', 'TEST_AK_SECRET&').update('GET&%2F&' + pe(canon)).digest('base64');
  assert.equal(sig, expectSig);
});

test('CreateToken 响应解析与 token 缓存有效期（提前 60 秒刷新）', () => {
  const { get } = loadStt();
  const parse = get('sttParseTokenResponse');
  assert.deepEqual(plain(parse('{"Token":{"Id":"tok-abc","ExpireTime":2000000000},"RequestId":"r1"}')), { ok: true, token: 'tok-abc', expireTime: 2000000000 });
  const err = plain(parse('{"Code":"InvalidAccessKeyId.NotFound","Message":"specified access key is not found"}'));
  assert.equal(err.ok, false);
  assert.equal(err.code, 'InvalidAccessKeyId.NotFound');
  assert.equal(err.message, '语音识别服务暂不可用，请稍后再试');
  assert.equal(JSON.stringify(err).includes('InvalidAccessKeyId.NotFound') && err.message.includes('InvalidAccessKeyId'), false);
  assert.equal(parse('not json').ok, false);
  assert.equal(parse('{"Token":{}}').ok, false);
  assert.equal(parse('').ok, false);
  const valid = get('sttTokenStillValid');
  assert.equal(valid({ token: 't', expireAt: 1000 }, 500), true);
  assert.equal(valid({ token: 't', expireAt: 1000 }, 940), false);
  assert.equal(valid({ token: 't', expireAt: 1000 }, 950), false);
  assert.equal(valid({ token: '', expireAt: 2000 }, 500), false);
  assert.equal(valid(null, 500), false);
});

test('一句话识别 /stream/v1/asr 请求构造、响应解析与中文错误映射（不泄露 token/key）', () => {
  const { get } = loadStt();
  const cfg = { appKey: 'demo-appkey', format: 'wav', sampleRate: 16000, recognizerEndpoint: 'https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/asr' };
  const token = 'tok+with/special=chars';
  const audio = new Uint8Array([1, 2, 3, 4]);
  const req = get('sttBuildRecognizerRequest')(cfg, token, audio, 'sig');
  const u = new URL(req.url);
  assert.equal(u.searchParams.get('appkey'), 'demo-appkey');
  assert.equal(u.searchParams.get('format'), 'wav');
  assert.equal(u.searchParams.get('sample_rate'), '16000');
  assert.equal(u.searchParams.has('token'), false);
  assert.equal(req.url.includes(token), false);
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['Content-Type'], 'application/octet-stream');
  assert.equal(req.headers['X-NLS-Token'], token);
  assert.equal(req.body, audio);
  assert.equal(req.signal, 'sig');
  assert.equal(req.url.includes('Authorization'), false);
  const parse = get('sttParseAsrResponse');
  const okJson = JSON.stringify({ task_id: 't1', result: ' 北京的天气。 ', status: 20000000, message: 'SUCCESS' });
  assert.deepEqual(plain(parse(okJson)), { ok: true, text: '北京的天气。' });
  const empty = plain(parse(JSON.stringify({ task_id: 't1', result: '', status: 20000000, message: 'SUCCESS' })));
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'empty');
  assert.ok(empty.message.includes('没有识别到语音内容'));
  const tokenErr = plain(parse(JSON.stringify({ status: 40000001, message: 'Invalid token' })));
  assert.equal(tokenErr.ok, false);
  assert.equal(tokenErr.code, '40000001');
  assert.equal(tokenErr.message, '语音识别服务暂不可用，请稍后再试');
  const appkeyErr = plain(parse(JSON.stringify({ status: 40020105, message: 'Appkey not exist' })));
  assert.equal(appkeyErr.ok, false);
  assert.equal(appkeyErr.message, '语音识别服务暂不可用，请稍后再试');
  const fmtErr = plain(parse(JSON.stringify({ status: 40000003, message: 'bad format' })));
  assert.equal(fmtErr.ok, false);
  assert.equal(fmtErr.message, '录音格式异常，请重试');
  const bad = plain(parse('<html>gateway error</html>'));
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'bad_response');
  const map = get('sttNlsStatusMessage');
  assert.equal(map('20000000'), '');
  assert.equal(map('40000003'), '录音格式异常，请重试');
  assert.equal(map('40000001'), '语音识别服务暂不可用，请稍后再试');
  assert.equal(map('40020105'), '语音识别服务暂不可用，请稍后再试');
  assert.equal(map('40020106'), '语音识别服务暂不可用，请稍后再试');
  const errText = get('sttErrText');
  assert.ok(errText({ name: 'AbortError' }).includes('超时'));
  assert.ok(errText({ sttTimeout: true }).includes('超时'));
  assert.ok(errText({ name: 'TypeError' }).includes('网络'));
  assert.equal(errText({ sttMessage: '没有识别到语音内容，请靠近麦克风再试一次' }), '没有识别到语音内容，请靠近麦克风再试一次');
  assert.equal(errText({ sttCode: '40000003' }), '录音格式异常，请重试');
  assert.equal(errText({ httpStatus: 403 }), '语音识别服务暂不可用，请稍后再试');
  assert.equal(errText(null), '语音识别服务暂不可用，请稍后再试');
  assert.equal(/设置|填写|API Key/.test(errText({ sttCode: 'missing_appKey' })), false);
});

test('PCM 合并/重采样/WAV 16k 编码/时长大小限制', () => {
  const { get } = loadStt();
  const combine = get('sttCombineChunks');
  const c = combine([new Float32Array([1, 2]), new Float32Array([3, 4])]);
  assert.deepEqual(Array.from(c), [1, 2, 3, 4]);
  const resample = get('sttResampleLinear');
  const input = new Float32Array(4800).fill(0.5);
  const out = resample(input, 48000, 16000);
  assert.equal(out.length, 1600);
  out.forEach(v => assert.ok(Math.abs(v - 0.5) < 1e-6));
  assert.equal(resample(input, 48000, 48000).length, 4800);
  assert.equal(resample([], 48000, 16000).length, 0);
  assert.equal(resample(new Float32Array([0, 1, 0, -1]), 32000, 16000).length, 2);
  const encode = get('sttEncodeWav');
  const wav = encode(new Float32Array([0, 0.5, -0.5, 1, -1]), 16000);
  assert.equal(wav.length, 44 + 10);
  const buf = Buffer.from(wav);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.readUInt32LE(4), 36 + 10);
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(buf.toString('ascii', 12, 16), 'fmt ');
  assert.equal(buf.readUInt16LE(20), 1);
  assert.equal(buf.readUInt16LE(22), 1);
  assert.equal(buf.readUInt32LE(24), 16000);
  assert.equal(buf.readUInt32LE(28), 32000);
  assert.equal(buf.readUInt16LE(32), 2);
  assert.equal(buf.readUInt16LE(34), 16);
  assert.equal(buf.toString('ascii', 36, 40), 'data');
  assert.equal(buf.readUInt32LE(40), 10);
  assert.equal(buf.readInt16LE(44), 0);
  assert.equal(buf.readInt16LE(46), Math.round(0.5 * 32767));
  assert.equal(buf.readInt16LE(48), Math.round(-0.5 * 32768));
  assert.equal(buf.readInt16LE(50), 32767);
  assert.equal(buf.readInt16LE(52), -32768);
  const built = get('sttBuildPcmWav')([new Float32Array(4800).fill(0.25)], 48000);
  assert.equal(built.samples, 1600);
  assert.equal(Buffer.from(built.wav).readUInt32LE(24), 16000);
  assert.equal(built.wav.length, 44 + 1600 * 2);
  const lim = get('sttCheckLimits');
  assert.equal(lim(59000, 1024).ok, true);
  assert.equal(lim(60001, 1024).code, 'too_long');
  assert.equal(lim(1000, 5 * 1024 * 1024 + 1).code, 'too_large');
  assert.equal(lim(1000, 5 * 1024 * 1024).ok, true);
});

test('STT 状态机与麦克风错误中文提示', () => {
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
  const mic = get('sttMicErrorMessage');
  assert.ok(mic('NotAllowedError').includes('权限'));
  assert.ok(mic('PermissionDeniedError').includes('权限'));
  assert.ok(mic('NotFoundError').includes('麦克风'));
  assert.ok(mic('NotReadableError').includes('占用'));
  assert.ok(mic('UnknownThing').includes('无法访问麦克风'));
});

test('旧数据兼容：normalize 丢弃 settings.stt（旧用户配置/密钥不再保存）', () => {
  const h = loadBoot();
  const raw = { settings: { theme: 'yellow', ai: { apiKey: 'ai-dummy' }, stt: { baseUrl: 'https://old.example', apiKey: 'stt-old-secret', model: 'm', language: 'zh' } }, records: [], chat: [] };
  const { state } = h.normalize(raw);
  assert.equal('stt' in state.settings, false);
  assert.equal('stt-old-secret' in state.settings ? true : false, false);
  assert.equal(JSON.stringify(state).includes('stt-old-secret'), false);
  assert.equal(JSON.stringify(state).includes('old.example'), false);
  assert.equal(state.settings.ai.apiKey, 'ai-dummy');
});

test('Android WebView 录音权限：Manifest 同时声明 RECORD_AUDIO 与 MODIFY_AUDIO_SETTINGS', () => {
  const manifest = fs.readFileSync(path.join(__dirname, '..', 'android', 'AndroidManifest.xml'), 'utf8');
  assert.ok(manifest.includes('android.permission.RECORD_AUDIO'));
  // Chromium 的音频采集要求两者同时声明；缺 MODIFY_AUDIO_SETTINGS 时 getUserMedia 报 NotReadableError
  assert.ok(manifest.includes('android.permission.MODIFY_AUDIO_SETTINGS'));
});
