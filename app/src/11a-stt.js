  // ---------- 内置阿里云 NLS 语音识别（录音文件识别极速版 FlashRecognizer）+ 录音按钮 ----------
  const STT_MAX_RECORD_MS = 60000;            // 单次最长录音 60 秒（到时自动停止并识别）
  const STT_MAX_BYTES = 5 * 1024 * 1024;      // 录音安全上限 5MB
  const STT_REQUEST_TIMEOUT_MS = 30000;       // 获取 token + 识别整体超时 30 秒
  const STT_TARGET_SAMPLE_RATE = 16000;       // NLS 要求 8000/16000；这里统一单声道 16k 16bit WAV
  let sttUiState = 'idle';                    // idle | requesting | recording | transcribing
  let sttSessionId = 0;
  let sttStream = null;
  let sttAudioCtx = null;
  let sttMediaSource = null;
  let sttProcessor = null;
  let sttGain = null;
  let sttPcmChunks = [];
  let sttPcmSamples = 0;
  let sttCaptureRate = 48000;
  let sttRecordStartedAt = 0;
  let sttMaxTimer = null;
  let sttTickTimer = null;
  let sttAbortCtrl = null;
  let sttReqSeq = 0;
  let sttPermissionResolve = null;
  let sttPermissionTimer = null;
  let sttTokenCache = { token: '', expireAt: 0 };

  // ---- 纯函数：阿里云 RPC 签名 / CreateToken / FlashRecognizer / WAV / 状态机 ----
  function sttPercentEncode(s) {
    return encodeURIComponent(String(s == null ? '' : s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '%20');
  }
  function sttUtf8Bytes(str) {
    const s = String(str == null ? '' : str);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      else if (c < 0xD800 || c >= 0xE000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      else {
        i++;
        const c2 = s.charCodeAt(i);
        const cp = 0x10000 + ((c & 0x3FF) << 10) + (c2 & 0x3FF);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
    }
    return out;
  }
  function sttBase64Bytes(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] & 255);
    return btoa(bin);
  }
  function sttSha1Bytes(input) {
    const msg = Array.from(input || []).map(b => b & 255);
    const bitLen = msg.length * 8;
    msg.push(0x80);
    while ((msg.length % 64) !== 56) msg.push(0);
    const hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
    let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
    const w = new Array(80);
    for (let off = 0; off < msg.length; off += 64) {
      for (let j = 0; j < 16; j++) w[j] = ((msg[off + j * 4] << 24) | (msg[off + j * 4 + 1] << 16) | (msg[off + j * 4 + 2] << 8) | msg[off + j * 4 + 3]) >>> 0;
      for (let j = 16; j < 80; j++) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let j = 0; j < 80; j++) {
        let f, k;
        if (j < 20) { f = ((b & c) | (~b & d)) >>> 0; k = 0x5A827999; }
        else if (j < 40) { f = (b ^ c ^ d) >>> 0; k = 0x6ED9EBA1; }
        else if (j < 60) { f = ((b & c) | (b & d) | (c & d)) >>> 0; k = 0x8F1BBCDC; }
        else { f = (b ^ c ^ d) >>> 0; k = 0xCA62C1D6; }
        const temp = (rotl(a, 5) + f + e + k + w[j]) >>> 0;
        e = d; d = c; c = rotl(b, 30); b = a; a = temp;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
    }
    const out = [];
    for (const h of [h0, h1, h2, h3, h4]) out.push((h >>> 24) & 255, (h >>> 16) & 255, (h >>> 8) & 255, h & 255);
    return out;
  }
  function sttHmacSha1Base64(keyStr, msgStr) {
    let key = sttUtf8Bytes(keyStr);
    if (key.length > 64) key = sttSha1Bytes(key);
    while (key.length < 64) key.push(0);
    const oKey = key.map(b => b ^ 0x5c), iKey = key.map(b => b ^ 0x36);
    const inner = sttSha1Bytes(iKey.concat(sttUtf8Bytes(msgStr)));
    const outer = sttSha1Bytes(oKey.concat(inner));
    return sttBase64Bytes(outer);
  }
  function sttCanonicalQuery(params) {
    const p = params || {};
    return Object.keys(p).sort().map(k => sttPercentEncode(k) + '=' + sttPercentEncode(p[k])).join('&');
  }
  // 阿里云 POP/RPC CreateToken（HMAC-SHA1）URL；secret/URL 不写日志、不进错误消息
  function sttBuildTokenUrl(cfg, timestamp, nonce) {
    const c = cfg || {};
    const params = {
      AccessKeyId: String(c.accessKeyId || ''),
      Action: 'CreateToken',
      Format: 'JSON',
      RegionId: String(c.region || 'cn-shanghai'),
      SignatureMethod: 'HMAC-SHA1',
      SignatureNonce: String(nonce || ''),
      SignatureVersion: '1.0',
      Timestamp: String(timestamp || ''),
      Version: '2019-02-28'
    };
    const canonical = sttCanonicalQuery(params);
    const stringToSign = 'GET&%2F&' + sttPercentEncode(canonical);
    const signature = sttHmacSha1Base64(String(c.accessKeySecret || '') + '&', stringToSign);
    const base = String(c.tokenEndpoint || '');
    return base + (base.includes('?') ? '&' : '?') + 'Signature=' + sttPercentEncode(signature) + '&' + canonical;
  }
  function sttParseTokenResponse(bodyText) {
    let data;
    try { data = JSON.parse(String(bodyText == null ? '' : bodyText)); } catch (e) { return { ok: false, code: 'bad_token', message: '语音识别服务暂不可用，请稍后再试' }; }
    if (data && data.Token && typeof data.Token.Id === 'string' && data.Token.Id && Number.isFinite(Number(data.Token.ExpireTime))) {
      return { ok: true, token: data.Token.Id, expireTime: Number(data.Token.ExpireTime) };
    }
    return { ok: false, code: data && data.Code ? String(data.Code) : 'bad_token', message: '语音识别服务暂不可用，请稍后再试' };
  }
  function sttTokenStillValid(cache, nowSec) {
    return !!(cache && cache.token && Number.isFinite(Number(cache.expireAt)) && Number(cache.expireAt) > Number(nowSec) + 60);
  }
  function sttBuildRecognizerUrl(cfg, token, format, sampleRate) {
    const c = cfg || {};
    const base = String(c.recognizerEndpoint || '');
    const q = [
      'appkey=' + sttPercentEncode(c.appKey),
      'token=' + sttPercentEncode(token),
      'format=' + sttPercentEncode(format || c.format || 'wav'),
      'sample_rate=' + sttPercentEncode(sampleRate || c.sampleRate || 16000)
    ].join('&');
    return base + (base.includes('?') ? '&' : '?') + q;
  }
  function sttBuildRecognizerRequest(cfg, token, audioBytes, signal) {
    return {
      url: sttBuildRecognizerUrl(cfg, token, cfg && cfg.format, (cfg && cfg.sampleRate) || STT_TARGET_SAMPLE_RATE),
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: audioBytes,
      signal: signal || undefined
    };
  }
  function sttNlsStatusMessage(code) {
    const c = String(code == null ? '' : code);
    if (c === '20000000') return '';
    if (c === '40000003') return '录音格式异常，请重试';
    if (c === 'empty') return '没有识别到语音内容，请靠近麦克风再试一次';
    if (c === 'bad_response') return '语音识别服务暂不可用，请稍后再试';
    return '语音识别服务暂不可用，请稍后再试';
  }
  // FlashRecognizer 响应：status 20000000 成功，文本位于 flash_result.sentences[].text（不从 result 读）
  function sttParseFlashResponse(bodyText) {
    let data;
    try { data = JSON.parse(String(bodyText == null ? '' : bodyText)); } catch (e) { return { ok: false, code: 'bad_response', message: sttNlsStatusMessage('bad_response') }; }
    if (!data || typeof data !== 'object') return { ok: false, code: 'bad_response', message: sttNlsStatusMessage('bad_response') };
    if (Number(data.status) !== 20000000) {
      const code = data.status == null ? 'status_error' : String(data.status);
      return { ok: false, code, message: sttNlsStatusMessage(code) };
    }
    const sentences = data.flash_result && Array.isArray(data.flash_result.sentences) ? data.flash_result.sentences : [];
    const text = sentences.map(s => s && typeof s.text === 'string' ? s.text : '').join('').trim();
    if (!text) return { ok: false, code: 'empty', message: '没有识别到语音内容，请靠近麦克风再试一次' };
    return { ok: true, text };
  }
  function sttErrText(e) {
    if (!e) return '语音识别服务暂不可用，请稍后再试';
    if (e.sttTimeout || e.name === 'AbortError') return '语音识别超时，请检查网络后重试';
    if (e.sttMessage) return String(e.sttMessage);
    if (e.name === 'TypeError') return '网络连接失败，请检查网络后重试';
    if (e.sttCode === 'empty') return '没有识别到语音内容，请靠近麦克风再试一次';
    if (e.sttCode === '40000003') return '录音格式异常，请重试';
    return '语音识别服务暂不可用，请稍后再试';
  }
  function sttMicErrorMessage(name) {
    switch (String(name || '')) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return '未授予麦克风权限，无法录音。请在系统设置里允许「记账」使用麦克风后重试';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return '没有检测到可用的麦克风（模拟器可能未配置音频输入）';
      case 'NotReadableError':
      case 'TrackStartError':
        return '麦克风被其他应用占用或无法启动，请稍后重试';
      case 'SecurityError':
        return '当前环境不允许录音';
      case 'AbortError':
        return '录音已中断，请重试';
      default:
        return '无法访问麦克风，请检查系统权限和麦克风设备';
    }
  }
  function sttCheckLimits(durationMs, bytes, maxMs, maxBytes) {
    const limMs = Number(maxMs) > 0 ? Number(maxMs) : STT_MAX_RECORD_MS;
    const limBytes = Number(maxBytes) > 0 ? Number(maxBytes) : STT_MAX_BYTES;
    if (Number(bytes) > limBytes) return { ok: false, code: 'too_large', message: '录音文件过大，请缩短录音后重试' };
    if (Number(durationMs) > limMs) return { ok: false, code: 'too_long', message: `录音最长 ${Math.round(limMs / 1000)} 秒，请缩短录音后重试` };
    return { ok: true, code: 'ok', message: '' };
  }
  function sttCombineChunks(chunks) {
    let total = 0;
    for (const c of chunks || []) total += c && c.length ? c.length : 0;
    const out = new Float32Array(total);
    let off = 0;
    for (const c of chunks || []) { if (c && c.length) { out.set(c, off); off += c.length; } }
    return out;
  }
  function sttResampleLinear(input, srcRate, targetRate) {
    const src = input || [];
    const sr = Number(srcRate) > 0 ? Number(srcRate) : 48000;
    const tr = Number(targetRate) > 0 ? Number(targetRate) : STT_TARGET_SAMPLE_RATE;
    if (!src.length) return new Float32Array(0);
    if (sr === tr) return new Float32Array(src);
    const outLen = Math.max(1, Math.round(src.length * tr / sr));
    const out = new Float32Array(outLen);
    const ratio = sr / tr;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.min(src.length - 1, Math.floor(pos));
      const i1 = Math.min(src.length - 1, i0 + 1);
      const frac = pos - i0;
      out[i] = (Number(src[i0]) || 0) * (1 - frac) + (Number(src[i1]) || 0) * frac;
    }
    return out;
  }
  // 单声道 16bit 16k PCM WAV（FlashRecognizer format=wav&sample_rate=16000）
  function sttEncodeWav(samples, sampleRate) {
    const sr = Number(sampleRate) > 0 ? Math.round(Number(sampleRate)) : STT_TARGET_SAMPLE_RATE;
    const len = samples ? samples.length : 0;
    const dataLen = len * 2;
    const buf = new ArrayBuffer(44 + dataLen);
    const dv = new DataView(buf);
    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i)); };
    writeStr(0, 'RIFF'); dv.setUint32(4, 36 + dataLen, true); writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    writeStr(36, 'data'); dv.setUint32(40, dataLen, true);
    for (let i = 0; i < len; i++) {
      let s = Number(samples[i]) || 0;
      s = Math.max(-1, Math.min(1, s));
      dv.setInt16(44 + i * 2, Math.round(s < 0 ? s * 32768 : s * 32767), true);
    }
    return new Uint8Array(buf);
  }
  function sttBuildPcmWav(chunks, srcRate) {
    const all = sttCombineChunks(chunks);
    const resampled = sttResampleLinear(all, srcRate, STT_TARGET_SAMPLE_RATE);
    const wav = sttEncodeWav(resampled, STT_TARGET_SAMPLE_RATE);
    return { wav, samples: resampled.length };
  }
  // 状态机：idle --start--> requesting --media_ready--> recording --stop--> transcribing --result/error/cancel--> idle
  function sttTransition(cur, event) {
    switch (cur) {
      case 'idle':
        return event === 'start' ? 'requesting' : 'idle';
      case 'requesting':
        if (event === 'media_ready') return 'recording';
        if (event === 'permission_denied' || event === 'media_error' || event === 'error' || event === 'cancel' || event === 'background') return 'idle';
        return 'requesting';
      case 'recording':
        if (event === 'stop') return 'transcribing';
        if (event === 'error' || event === 'cancel' || event === 'background') return 'idle';
        return 'recording';
      case 'transcribing':
        if (event === 'result' || event === 'error' || event === 'timeout' || event === 'cancel' || event === 'background') return 'idle';
        return 'transcribing';
      default:
        return 'idle';
    }
  }
  function sttNextAction(cur) {
    if (cur === 'idle') return 'start';
    if (cur === 'recording') return 'stop';
    if (cur === 'transcribing') return 'cancel';
    return 'none';
  }

  // ---- UI 状态与录音/识别实现 ----
  function sttBtnEl() { return typeof document !== 'undefined' && document ? document.getElementById('btn-stt') : null; }
  function sttStatusEl() { return typeof document !== 'undefined' && document ? document.getElementById('stt-status') : null; }
  function sttUpdateUi() {
    const btn = sttBtnEl(), status = sttStatusEl();
    if (btn) {
      btn.classList.toggle('recording', sttUiState === 'recording');
      btn.classList.toggle('busy', sttUiState === 'transcribing');
      btn.classList.toggle('requesting', sttUiState === 'requesting');
      btn.disabled = sttUiState === 'requesting';
      const label = sttUiState === 'recording' ? '停止录音并识别' : sttUiState === 'transcribing' ? '取消识别' : sttUiState === 'requesting' ? '正在准备麦克风' : '语音输入';
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
    if (status) {
      if (sttUiState === 'idle') { status.classList.remove('show'); status.textContent = ''; }
      else if (sttUiState === 'requesting') { status.textContent = '正在准备麦克风…'; status.classList.add('show'); }
      else if (sttUiState === 'recording') {
        const sec = Math.max(0, Math.floor((Date.now() - sttRecordStartedAt) / 1000));
        status.textContent = `正在录音 ${sec} 秒 · 再点麦克风停止`;
        status.classList.add('show');
      } else if (sttUiState === 'transcribing') { status.textContent = '识别中… · 点麦克风取消'; status.classList.add('show'); }
    }
  }
  function sttSetState(next) { sttUiState = next; sttUpdateUi(); }
  function sttClearTimers() {
    if (sttMaxTimer) { clearTimeout(sttMaxTimer); sttMaxTimer = null; }
    if (sttTickTimer) { clearInterval(sttTickTimer); sttTickTimer = null; }
  }
  function sttReleaseStream() {
    if (sttStream) {
      try { sttStream.getTracks().forEach(t => { try { t.stop(); } catch (e) { } }); } catch (e) { }
      sttStream = null;
    }
  }
  function sttReleaseAudio() {
    if (sttProcessor) { try { sttProcessor.onaudioprocess = null; sttProcessor.disconnect(); } catch (e) { } sttProcessor = null; }
    if (sttMediaSource) { try { sttMediaSource.disconnect(); } catch (e) { } sttMediaSource = null; }
    if (sttGain) { try { sttGain.disconnect(); } catch (e) { } sttGain = null; }
    if (sttAudioCtx) {
      const c = sttAudioCtx; sttAudioCtx = null;
      try { if (c.state !== 'closed' && typeof c.close === 'function') { const p = c.close(); if (p && p.catch) p.catch(() => { }); } } catch (e) { }
    }
    sttReleaseStream();
  }
  function sttAcceptPermission(granted) {
    if (sttPermissionTimer) { clearTimeout(sttPermissionTimer); sttPermissionTimer = null; }
    const r = sttPermissionResolve;
    sttPermissionResolve = null;
    if (r) { try { r(!!granted); } catch (e) { } }
  }
  function sttRequestPermission() {
    if (!(typeof window !== 'undefined' && window.Android && typeof window.Android.requestRecordAudioPermission === 'function')) return Promise.resolve(true);
    try { if (typeof window.Android.hasRecordAudioPermission === 'function' && window.Android.hasRecordAudioPermission()) return Promise.resolve(true); } catch (e) { }
    return new Promise(resolve => {
      sttPermissionResolve = resolve;
      if (sttPermissionTimer) clearTimeout(sttPermissionTimer);
      sttPermissionTimer = setTimeout(() => sttAcceptPermission(false), 90000);
      try { window.Android.requestRecordAudioPermission(); } catch (e) { sttAcceptPermission(false); }
    });
  }
  function sttResetIdle() {
    sttSessionId++;
    sttReqSeq++;
    if (sttAbortCtrl) { const c = sttAbortCtrl; sttAbortCtrl = null; try { c.abort(); } catch (e) { } }
    sttClearTimers();
    if (sttPermissionTimer) { clearTimeout(sttPermissionTimer); sttPermissionTimer = null; }
    const pr = sttPermissionResolve; sttPermissionResolve = null;
    if (pr) { try { pr(false); } catch (e) { } }
    sttPcmChunks = []; sttPcmSamples = 0;
    sttReleaseAudio();
    sttSetState('idle');
  }
  function resetSttForDataChange() { if (sttUiState !== 'idle') sttResetIdle(); }
  function sttOnHidden(fromVisibility) {
    if (sttUiState === 'idle') return;
    // 系统权限弹窗会使 Activity onPause；此时权限 Promise 还挂着，先等回调，随后按 document.hidden 决定是否继续
    if (sttUiState === 'requesting' && sttPermissionResolve) return;
    sttResetIdle();
  }

  async function sttFetchToken(cfg, signal) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (sttTokenStillValid(sttTokenCache, nowSec)) return sttTokenCache.token;
    const ts = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    let nonce = '';
    try { if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') nonce = crypto.randomUUID(); } catch (e) { }
    if (!nonce) nonce = Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    const url = sttBuildTokenUrl(cfg, ts, nonce);
    let resp;
    try { resp = await fetch(url, { method: 'GET', signal: signal || undefined }); }
    catch (e) {
      const err = new Error('token network');
      err.sttPhase = 'token';
      err.name = e && e.name ? e.name : 'Error';
      throw err;
    }
    let bodyText = '';
    try { bodyText = await resp.text(); } catch (e) { bodyText = ''; }
    if (!resp.ok) {
      let code = '';
      try { const d = JSON.parse(bodyText); if (d && d.Code) code = String(d.Code); } catch (e) { }
      const err = new Error('token http ' + resp.status);
      err.httpStatus = resp.status;
      err.sttPhase = 'token';
      err.sttCode = code;
      throw err;
    }
    const parsed = sttParseTokenResponse(bodyText);
    if (!parsed.ok) {
      const err = new Error('token parse');
      err.sttPhase = 'token';
      err.sttCode = parsed.code;
      throw err;
    }
    sttTokenCache = { token: parsed.token, expireAt: parsed.expireTime };
    return parsed.token;
  }

  async function startSttRecording() {
    if (sttUiState !== 'idle') return;
    const cfg = sttBuiltinConfig();
    const check = sttBuiltinValidate(cfg);
    if (!check.ok) { toast('语音识别服务暂不可用，请稍后再试'); return; }
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || !AC || typeof AC.prototype.createScriptProcessor !== 'function') {
      toast('当前环境不支持录音，请确认系统 WebView 已更新');
      return;
    }
    const session = ++sttSessionId;
    sttSetState('requesting');
    let granted = false;
    try { granted = await sttRequestPermission(); } catch (e) { granted = false; }
    if (session !== sttSessionId || sttUiState !== 'requesting') return;
    if (!granted) { sttSetState('idle'); toast(sttMicErrorMessage('NotAllowedError')); return; }
    if (typeof document !== 'undefined' && document.hidden) { sttSetState('idle'); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      if (session !== sttSessionId || sttUiState !== 'requesting') return;
      sttSetState('idle');
      toast(sttMicErrorMessage(e && e.name));
      return;
    }
    if (session !== sttSessionId || sttUiState !== 'requesting') { try { stream.getTracks().forEach(t => t.stop()); } catch (e) { } return; }
    let ctx = null, source = null, processor = null, gain = null;
    try {
      ctx = new AC();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') { try { const rp = ctx.resume(); if (rp && rp.catch) rp.catch(() => { }); } catch (e) { } }
      source = ctx.createMediaStreamSource(stream);
      processor = ctx.createScriptProcessor(4096, 1, 1);
      gain = ctx.createGain();
      gain.gain.value = 0;
      sttPcmChunks = []; sttPcmSamples = 0;
      sttCaptureRate = Number(ctx.sampleRate) || 48000;
      processor.onaudioprocess = (ev) => {
        if (sttUiState !== 'recording') return;
        const inp = ev && ev.inputBuffer ? ev.inputBuffer.getChannelData(0) : null;
        if (inp && inp.length) {
          sttPcmChunks.push(new Float32Array(inp));
          sttPcmSamples += inp.length;
        }
      };
      source.connect(processor);
      processor.connect(gain);
      gain.connect(ctx.destination);
    } catch (e) {
      try { stream.getTracks().forEach(t => t.stop()); } catch (e2) { }
      if (processor) { try { processor.disconnect(); } catch (e3) { } }
      if (source) { try { source.disconnect(); } catch (e4) { } }
      if (gain) { try { gain.disconnect(); } catch (e5) { } }
      if (ctx) { try { if (typeof ctx.close === 'function') ctx.close(); } catch (e6) { } }
      sttSetState('idle');
      toast('无法启动录音，请检查麦克风后重试');
      return;
    }
    sttStream = stream; sttAudioCtx = ctx; sttMediaSource = source; sttProcessor = processor; sttGain = gain;
    sttRecordStartedAt = Date.now();
    sttSetState('recording');
    sttClearTimers();
    sttMaxTimer = setTimeout(() => { if (sttUiState === 'recording') stopSttRecording(true); }, STT_MAX_RECORD_MS);
    sttTickTimer = setInterval(() => { if (sttUiState === 'recording') sttUpdateUi(); }, 1000);
  }
  function stopSttRecording(auto) {
    if (sttUiState !== 'recording') return;
    if (auto) toast('已到最长录音时长，自动停止并识别…');
    sttClearTimers();
    sttSetState('transcribing');
    const durationMs = Math.max(0, Date.now() - sttRecordStartedAt);
    const chunks = sttPcmChunks.slice();
    const sampleCount = sttPcmSamples;
    const rate = sttCaptureRate;
    sttPcmChunks = []; sttPcmSamples = 0;
    sttReleaseAudio();
    if (!chunks.length || !sampleCount) { sttSetState('idle'); toast('没有录到声音，请检查麦克风后重试'); return; }
    let built;
    try { built = sttBuildPcmWav(chunks, rate); } catch (e) { sttSetState('idle'); toast('录音数据异常，请重试'); return; }
    const lim = sttCheckLimits(durationMs, built.wav.length, STT_MAX_RECORD_MS + 1500, STT_MAX_BYTES);
    if (!lim.ok) { sttSetState('idle'); toast(lim.message); return; }
    transcribeStt(built.wav);
  }
  async function transcribeStt(wav) {
    const cfg = sttBuiltinConfig();
    const check = sttBuiltinValidate(cfg);
    if (!check.ok) { sttSetState('idle'); toast('语音识别服务暂不可用，请稍后再试'); return; }
    if (sttAbortCtrl) { const old = sttAbortCtrl; sttAbortCtrl = null; try { old.abort(); } catch (e) { } }
    const reqSeq = ++sttReqSeq;
    const ctrl = new AbortController();
    sttAbortCtrl = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch (e) { } }, STT_REQUEST_TIMEOUT_MS);
    sttSetState('transcribing');
    try {
      const token = await sttFetchToken(cfg, ctrl.signal);
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      const req = sttBuildRecognizerRequest(cfg, token, wav, ctrl.signal);
      const resp = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: req.signal });
      const bodyText = await resp.text();
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      if (!resp.ok) {
        const err = new Error('http ' + resp.status);
        err.httpStatus = resp.status;
        err.sttPhase = 'recognizer';
        throw err;
      }
      const parsed = sttParseFlashResponse(bodyText);
      if (!parsed.ok) {
        const err = new Error(parsed.code);
        err.sttCode = parsed.code;
        err.sttMessage = parsed.message;
        err.sttPhase = 'recognizer';
        throw err;
      }
      const input = typeof document !== 'undefined' && document ? document.getElementById('chat-input') : null;
      if (input) {
        const prev = String(input.value || '').trimEnd();
        input.value = prev ? (prev + ' ' + parsed.text) : parsed.text;
        if (typeof syncSendBtn === 'function') syncSendBtn();
      }
      sttSetState('idle');
      toast('语音已转成文字，请确认后发送');
    } catch (e) {
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      sttSetState('idle');
      if (timedOut) { const err = new Error('timeout'); err.name = 'AbortError'; toast(sttErrText(err)); }
      else toast(e && e.sttMessage ? e.sttMessage : sttErrText(e));
    } finally {
      clearTimeout(timer);
      if (sttAbortCtrl === ctrl) sttAbortCtrl = null;
    }
  }
  function onSttClick() {
    if (sttUiState === 'idle') { startSttRecording(); return; }
    if (sttUiState === 'recording') { stopSttRecording(false); return; }
    if (sttUiState === 'transcribing') { sttResetIdle(); toast('已取消识别'); return; }
  }

  // ---- 绑定按钮/事件：点开始才采集；页面隐藏/切后台/离开自动停止并释放麦克风 ----
  if (typeof window !== 'undefined') {
    window.__onSttPermission = function (granted) { sttAcceptPermission(granted); };
    const prevAppPause = window.__appPause;
    window.__appPause = function () {
      sttOnHidden(false);
      if (typeof prevAppPause === 'function') { try { return prevAppPause(); } catch (e) { } }
    };
    if (typeof window.addEventListener === 'function') window.addEventListener('pagehide', () => sttOnHidden(true));
  }
  if (typeof document !== 'undefined' && document) {
    const sttBtn = document.getElementById('btn-stt');
    if (sttBtn) {
      sttBtn.innerHTML = uiIcon('mic', 21);
      sttBtn.onclick = onSttClick;
    }
    if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if (document.hidden) sttOnHidden(true); });
    sttUpdateUi();
  }
