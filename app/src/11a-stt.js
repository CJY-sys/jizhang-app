  // ---------- 外接 STT 语音识别（OpenAI 风格 POST /audio/transcriptions 或兼容接口） ----------
  const STT_MAX_RECORD_MS = 60000;            // 单次最长录音 60 秒（到时自动停止并识别）
  const STT_MAX_BYTES = 5 * 1024 * 1024;      // 录音安全上限 5MB
  const STT_REQUEST_TIMEOUT_MS = 30000;       // 识别请求超时 30 秒
  let sttUiState = 'idle';                    // idle | requesting | recording | transcribing
  let sttSessionId = 0;
  let sttStream = null;
  let sttRecorder = null;
  let sttChunks = [];
  let sttRecordStartedAt = 0;
  let sttMaxTimer = null;
  let sttTickTimer = null;
  let sttAbortCtrl = null;
  let sttReqSeq = 0;
  let sttPermissionResolve = null;
  let sttPermissionTimer = null;

  // ---- 纯函数：配置 / 请求构造 / 响应解析 / 限制 / 状态机 ----
  function sttConfig(settings) {
    const s = settings && typeof settings === 'object' ? settings : (typeof state !== 'undefined' && state ? state.settings : null);
    const src = s && s.stt && typeof s.stt === 'object' && !Array.isArray(s.stt) ? s.stt : {};
    const pick = (v, d) => { const x = String(v ?? '').trim(); return x || String(d ?? '').trim(); };
    return {
      baseUrl: pick(src.baseUrl, STT_DEFAULT_CONFIG.baseUrl),
      model: pick(src.model, STT_DEFAULT_CONFIG.model),
      apiKey: pick(src.apiKey, STT_DEFAULT_CONFIG.apiKey),
      language: src.language === undefined || src.language === null ? String(STT_DEFAULT_CONFIG.language ?? 'zh').trim() : String(src.language).trim()
    };
  }
  function sttValidateConfig(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : {};
    const baseUrl = String(c.baseUrl || '').trim();
    const apiKey = String(c.apiKey || '').trim();
    const model = String(c.model || '').trim();
    if (!baseUrl) return { ok: false, code: 'no_url', message: '还没有配置 STT 接口地址，请到「设置 → 外接 STT 语音识别」填写' };
    if (!/^https?:\/\//i.test(baseUrl)) return { ok: false, code: 'bad_url', message: 'STT 接口地址需要以 http:// 或 https:// 开头' };
    if (!apiKey) return { ok: false, code: 'no_key', message: '还没有配置 STT API Key，请到「设置 → 外接 STT 语音识别」填写' };
    if (!model) return { ok: false, code: 'no_model', message: '还没有配置 STT 模型名，请到「设置 → 外接 STT 语音识别」填写' };
    return { ok: true, code: 'ok', message: 'STT 已配置，可以录音' };
  }
  function sttEndpoint(baseUrl) {
    let u = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (/\/audio\/transcriptions$/i.test(u)) return u;
    if (!/\/v\d+[a-z0-9-]*$/i.test(u)) u += '/v1';
    return u + '/audio/transcriptions';
  }
  function sttFileNameForMime(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'speech.m4a';
    if (m.includes('ogg')) return 'speech.ogg';
    if (m.includes('wav')) return 'speech.wav';
    if (m.includes('mpeg') || m.includes('mp3')) return 'speech.mp3';
    return 'speech.webm';
  }
  function sttBuildFormData(cfg, blob, filename) {
    const c = cfg || {};
    const fd = new FormData();
    fd.append('file', blob, filename || 'speech.webm');
    fd.append('model', String(c.model || '').trim());
    const language = String(c.language || '').trim();
    if (language) fd.append('language', language);
    return fd;
  }
  function sttBuildRequest(cfg, blob, filename, signal) {
    const c = cfg || {};
    return {
      url: sttEndpoint(c.baseUrl),
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + String(c.apiKey || '').trim() },
      body: sttBuildFormData(c, blob, filename),
      signal: signal || undefined
    };
  }
  function sttParseResponse(bodyText, contentType) {
    const raw = String(bodyText ?? '').trim();
    const ct = String(contentType || '').toLowerCase();
    if (!raw) return { ok: false, code: 'empty_response', message: '语音识别服务返回了空内容' };
    if (ct.includes('json') || raw.startsWith('{')) {
      let data;
      try { data = JSON.parse(raw); } catch (e) { return { ok: false, code: 'bad_response', message: '语音识别服务返回格式异常' }; }
      const text = typeof data === 'string' ? data : (data && typeof data === 'object' ? (data.text ?? data.transcript ?? (data.data && data.data.text) ?? '') : '');
      const clean = String(text ?? '').trim();
      if (!clean) return { ok: false, code: 'empty', message: '没有识别到语音内容，请靠近麦克风再试一次' };
      return { ok: true, text: clean };
    }
    if (ct.includes('json')) return { ok: false, code: 'bad_response', message: '语音识别服务返回格式异常' };
    if (ct.includes('html')) return { ok: false, code: 'bad_response', message: '语音识别服务返回了网页而不是识别结果，请检查接口地址' };
    const clean = raw.replace(/^"|"$/g, '').trim();
    if (!clean) return { ok: false, code: 'empty', message: '没有识别到语音内容，请靠近麦克风再试一次' };
    return { ok: true, text: clean };
  }
  function sttErrText(e) {
    if (!e) return '语音识别失败，请重试';
    const status = Number(e.httpStatus) || 0;
    if (status === 401 || status === 403) return 'STT Key 无效或无权限，请检查设置';
    if (status === 404) return 'STT 接口地址或模型不对（HTTP 404）';
    if (status === 413) return '录音文件过大，请缩短录音后重试';
    if (status === 429) return 'STT 请求过于频繁，请稍后再试';
    if (status >= 500) return 'STT 服务暂时不可用（HTTP ' + status + '），请稍后再试';
    if (status) return 'STT 服务返回错误（HTTP ' + status + '）';
    if (e.sttMessage) return String(e.sttMessage);
    if (e.name === 'AbortError') return '语音识别超时，请检查网络后重试';
    if (e.name === 'TypeError') return '网络连接失败，请检查 STT 地址或网络';
    return '语音识别失败，请检查网络或 STT 配置后重试';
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

  // ---- UI 状态与录音/请求实现 ----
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
  function sttPickMimeType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
    const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/wav'];
    for (const t of list) { try { if (MediaRecorder.isTypeSupported(t)) return t; } catch (e) { } }
    return '';
  }
  function sttResetIdle() {
    sttSessionId++;
    sttReqSeq++;
    if (sttAbortCtrl) { const c = sttAbortCtrl; sttAbortCtrl = null; try { c.abort(); } catch (e) { } }
    sttClearTimers();
    if (sttPermissionTimer) { clearTimeout(sttPermissionTimer); sttPermissionTimer = null; }
    const pr = sttPermissionResolve; sttPermissionResolve = null;
    if (pr) { try { pr(false); } catch (e) { } }
    if (sttRecorder) {
      try { sttRecorder.onstop = null; sttRecorder.onerror = null; if (sttRecorder.state !== 'inactive') sttRecorder.stop(); } catch (e) { }
      sttRecorder = null;
    }
    sttChunks = [];
    sttReleaseStream();
    sttSetState('idle');
  }
  function resetSttForDataChange() { if (sttUiState !== 'idle') sttResetIdle(); }
  function sttOnHidden(fromVisibility) {
    if (sttUiState === 'idle') return;
    // 系统权限弹窗会使 Activity onPause；此时权限 Promise 还挂着，先等回调，随后按 document.hidden 决定是否继续
    if (sttUiState === 'requesting' && sttPermissionResolve) return;
    sttResetIdle();
  }

  async function startSttRecording() {
    if (sttUiState !== 'idle') return;
    const cfg = sttConfig(state.settings);
    const check = sttValidateConfig(cfg);
    if (!check.ok) { toast(check.message); return; }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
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
    let rec;
    try {
      const mime = sttPickMimeType();
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      try { rec = new MediaRecorder(stream); } catch (e2) {
        try { stream.getTracks().forEach(t => t.stop()); } catch (e3) { }
        sttSetState('idle'); toast('无法启动录音，请检查麦克风后重试'); return;
      }
    }
    sttStream = stream; sttRecorder = rec; sttChunks = []; sttRecordStartedAt = Date.now();
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) sttChunks.push(ev.data); };
    rec.onerror = () => { sttResetIdle(); toast('录音出错，请重试'); };
    rec.onstop = () => { finalizeSttRecording(); };
    try { rec.start(); } catch (e) { sttResetIdle(); toast('无法开始录音，请重试'); return; }
    sttSetState('recording');
    sttClearTimers();
    sttMaxTimer = setTimeout(() => { if (sttUiState === 'recording') stopSttRecording(true); }, STT_MAX_RECORD_MS);
    sttTickTimer = setInterval(() => { if (sttUiState === 'recording') sttUpdateUi(); }, 1000);
  }
  function stopSttRecording(auto) {
    if (sttUiState !== 'recording' || !sttRecorder) return;
    if (auto) toast('已到最长录音时长，自动停止并识别…');
    sttClearTimers();
    sttSetState('transcribing');
    try {
      if (sttRecorder.state !== 'inactive') sttRecorder.stop();
      else finalizeSttRecording();
    } catch (e) { sttResetIdle(); toast('停止录音失败，请重试'); }
  }
  async function finalizeSttRecording() {
    if (sttUiState !== 'transcribing') return;
    const rec = sttRecorder;
    const chunks = sttChunks.slice();
    const mime = (rec && rec.mimeType) || (chunks[0] && chunks[0].type) || 'audio/webm';
    const durationMs = Math.max(0, Date.now() - sttRecordStartedAt);
    const totalBytes = chunks.reduce((n, b) => n + ((b && b.size) || 0), 0);
    sttRecorder = null; sttChunks = [];
    sttReleaseStream();
    const lim = sttCheckLimits(durationMs, totalBytes, STT_MAX_RECORD_MS + 1500, STT_MAX_BYTES);
    if (!lim.ok) { sttSetState('idle'); toast(lim.message); return; }
    if (!chunks.length || totalBytes <= 0) { sttSetState('idle'); toast('没有录到声音，请检查麦克风后重试'); return; }
    let blob;
    try { blob = new Blob(chunks, { type: mime }); }
    catch (e) { sttSetState('idle'); toast('录音数据异常，请重试'); return; }
    await transcribeStt(blob, mime);
  }
  async function transcribeStt(blob, mime) {
    const cfg = sttConfig(state.settings);
    const check = sttValidateConfig(cfg);
    if (!check.ok) { sttSetState('idle'); toast(check.message); return; }
    if (sttAbortCtrl) { const old = sttAbortCtrl; sttAbortCtrl = null; try { old.abort(); } catch (e) { } }
    const reqSeq = ++sttReqSeq;
    const ctrl = new AbortController();
    sttAbortCtrl = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch (e) { } }, STT_REQUEST_TIMEOUT_MS);
    sttSetState('transcribing');
    try {
      const req = sttBuildRequest(cfg, blob, sttFileNameForMime(mime), ctrl.signal);
      const resp = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: req.signal });
      if (!resp.ok) { const err = new Error('http ' + resp.status); err.httpStatus = resp.status; throw err; }
      const ct = (resp.headers && typeof resp.headers.get === 'function') ? (resp.headers.get('content-type') || '') : '';
      const bodyText = await resp.text();
      if (reqSeq !== sttReqSeq || sttUiState !== 'transcribing') return;
      const parsed = sttParseResponse(bodyText, ct);
      if (!parsed.ok) { const err = new Error(parsed.message); err.sttMessage = parsed.message; throw err; }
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
      toast(timedOut ? sttErrText(Object.assign(new Error('timeout'), { name: 'AbortError' })) : (e && e.sttMessage ? e.sttMessage : sttErrText(e)));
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
