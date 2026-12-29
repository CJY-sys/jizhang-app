  // ---------- 内置 STT 配置（阿里云智能语音交互 NLS 一句话识别 RESTful API /stream/v1/asr） ----------
  // 用户无需在设置里填写任何 STT 接口/密钥。以下仅做轻量混淆（分段 XOR + Base64），只防 casual 浏览，
  // 不是强加密；前端包可被拆包/逆向是已知取舍，切勿将明文凭证写入报告/日志/提示/提交信息。
  // 维护方式：用 `node tools/stt-protect.js "<值>"` 生成分段数组替换下面 STT_BUILTIN_OBF 对应项；
  // 已内置 NLS AccessKey ID/Secret/AppKey；识别接口使用支持免费试用的一句话识别（≤1 分钟、WAV 16k、X-NLS-Token 头）。
  const STT_OBF_KEY = [0x5A, 0x9C, 0x33, 0xE1, 0x7B, 0x42, 0xD4, 0x18];
  const STT_BUILTIN_OBF = {
    akId: ["PfpL6Ak=","eLcTdYM=","N/5GvDw=","tItu7xU=","uYlWtQ=="],
    akSecret: ["Pp1l9F8=","fvITQb4=","Jctvjy0=","y6lUySs=","+p185+g=","IKFdp/0="],
    appKey: ["PcMz90k=","fbASe5o=","F99NiDU=","1g=="]
  };
  const STT_BUILTIN_META = {
    provider: 'aliyun-nls',
    region: 'cn-shanghai',
    tokenEndpoint: 'https://nls-meta.cn-shanghai.aliyuncs.com/',
    recognizerEndpoint: 'https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/asr',
    format: 'wav',
    sampleRate: 16000
  };
  function sttObfMask(i) { return STT_OBF_KEY[i % STT_OBF_KEY.length] ^ ((i * 7 + 0x2B) & 0xFF); }
  function sttEncodeBuiltin(value) {
    const s = String(value == null ? '' : value);
    const bytes = [];
    for (let i = 0; i < s.length; i++) bytes.push((s.charCodeAt(i) & 0xFF) ^ sttObfMask(i));
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 5) chunks.push(btoa(String.fromCharCode.apply(null, bytes.slice(i, i + 5))));
    return chunks;
  }
  function sttDecodeBuiltin(chunks) {
    const list = Array.isArray(chunks) ? chunks : [];
    const bytes = [];
    for (const c of list) {
      let raw;
      try { raw = atob(String(c || '')); } catch (e) { return ''; }
      for (let i = 0; i < raw.length; i++) bytes.push(raw.charCodeAt(i));
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] ^ sttObfMask(i));
    return out;
  }
  function sttBuiltinConfig() {
    return {
      provider: STT_BUILTIN_META.provider,
      region: STT_BUILTIN_META.region,
      tokenEndpoint: STT_BUILTIN_META.tokenEndpoint,
      recognizerEndpoint: STT_BUILTIN_META.recognizerEndpoint,
      format: STT_BUILTIN_META.format,
      sampleRate: STT_BUILTIN_META.sampleRate,
      accessKeyId: sttDecodeBuiltin(STT_BUILTIN_OBF.akId),
      accessKeySecret: sttDecodeBuiltin(STT_BUILTIN_OBF.akSecret),
      appKey: sttDecodeBuiltin(STT_BUILTIN_OBF.appKey)
    };
  }
  function sttBuiltinMissing(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : sttBuiltinConfig();
    const missing = [];
    if (!String(c.accessKeyId || '').trim()) missing.push('accessKeyId');
    if (!String(c.accessKeySecret || '').trim()) missing.push('accessKeySecret');
    if (!String(c.appKey || '').trim()) missing.push('appKey');
    if (!String(c.tokenEndpoint || '').trim()) missing.push('tokenEndpoint');
    if (!String(c.recognizerEndpoint || '').trim()) missing.push('recognizerEndpoint');
    return missing;
  }
  function sttBuiltinValidate(cfg) {
    const c = cfg && typeof cfg === 'object' ? cfg : sttBuiltinConfig();
    const missing = sttBuiltinMissing(c);
    if (missing.length) return { ok: false, code: 'missing_' + missing[0], missing, message: '语音识别服务暂不可用，请稍后再试' };
    if (!/^https:\/\//i.test(String(c.tokenEndpoint || '')) || !/^https:\/\//i.test(String(c.recognizerEndpoint || ''))) {
      return { ok: false, code: 'bad_endpoint', missing, message: '语音识别服务暂不可用，请稍后再试' };
    }
    return { ok: true, code: 'ok', missing: [], message: 'ok' };
  }
