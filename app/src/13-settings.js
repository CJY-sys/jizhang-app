  // ---------- 设置 ----------
  let aiModelOptions = [];
  // 点模型下拉外面才收起，保证下拉里可以上下滑动而不被打断
  document.addEventListener('pointerdown', (e) => {
    const dd = document.getElementById('s-ai-model-dropdown');
    if (!dd || !dd.classList.contains('show')) return;
    const picker = dd.closest('.model-picker');
    if (picker && picker.contains(e.target)) return;
    dd.classList.remove('show');
  }, true);
  function renderBudget() {
    const s = state.settings;
    $('#budget-scroll').innerHTML = `
      <div class="set-group"><h3>周期</h3>
        <div class="set-row"><span>每期期初余额（元）<div class="desc">每期开始时的底钱，计入结余；默认为 0</div></span>
          <input type="number" id="s-init-bal" inputmode="decimal" min="0" step="1" placeholder="0" value="${s.initialBalance || ''}"></div>
        <div class="set-row"><span>每月重置日<div class="desc">一期从重置日到下月重置日前一天</div></span>
          <select id="s-reset">${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}" ${s.resetDay === i + 1 ? 'selected' : ''}>${i + 1} 号</option>`).join('')}</select></div>
        <div class="set-row"><span>手动开始新一期<div class="desc">发工资日不固定时用，从今天起算</div></span><button class="mini-btn" id="s-newcycle">开始</button></div>
        <div class="set-row"><span>进度条显示<div class="desc">今日可用下方的进度条，显示已用还是剩余</div></span>
          <select id="s-progress-mode"><option value="used" ${s.progressMode !== 'remain' ? 'selected' : ''}>已用多少</option><option value="remain" ${s.progressMode === 'remain' ? 'selected' : ''}>还剩多少</option></select></div>
      </div>
      <div class="set-group" id="set-ledgers"><h3>子账本</h3>
        ${state.ledgers.map(l => `<div class="set-row"><span>${esc(catName(l.categoryId))}<div class="desc">每期额度 ${money(l.budget || 0)} 元</div></span><button class="mini-btn" data-edit-ledger="${esc(l.id)}">编辑</button></div>`).join('') || '<div class="set-row"><span class="val">还没添加</span></div>'}
        <div class="set-row"><span>添加子账本</span><button class="mini-btn" id="s-add-ledger">+ 添加</button></div>
      </div>
      <div class="set-group" id="set-cats"><h3>分类</h3>
        <div class="set-row"><span>分类管理<div class="desc">自定义大类、语料库、图标与颜色</div></span><button class="mini-btn" id="b-cats">管理</button></div>
      </div>
      <div style="text-align:center;color:var(--text2);font-size:12px;padding:10px 0 20px">额度只是使用上限，不影响总账结余</div>`;
    $('#s-reset').onchange = (e) => {
      const v = +e.target.value;
      if (confirm(`重置日改为 ${v} 号？\n周期会按新规则重新划分，历史流水不会丢失，储蓄罐会按新周期重新对账。`)) { s.resetDay = v; s.cycleAnchor = null; ui.cycleStart = null; save(); settlePiggy(); toast('已修改重置日，储蓄罐已重新对账'); }
      else e.target.value = s.resetDay;
    };
    $('#s-newcycle').onclick = () => {
      if (confirm('从今天起开始新一期？本期统计会重新计算，历史流水保留，储蓄罐会重新对账。')) { s.cycleAnchor = todayStr(); ui.cycleStart = null; save(); settlePiggy(); toast('已开始新一期，储蓄罐已重新对账'); }
    };
    $('#s-add-ledger').onclick = () => openLedgerModal();
    $('#b-cats').onclick = () => show('cats');
    $$('[data-edit-ledger]').forEach(b => b.onclick = () => openLedgerModal(null, b.dataset.editLedger));
    $('#s-init-bal').onchange = (e) => { const raw = parseFloat(e.target.value); s.initialBalance = Number.isFinite(raw) ? roundMoney(Math.max(0, raw)) : 0; e.target.value = s.initialBalance || ''; save(); settlePiggy(); toast('已保存期初余额'); };
    $('#s-progress-mode').onchange = (e) => { s.progressMode = e.target.value; save(); toast('已切换，回账本页查看'); };
  }

  function renderSettings() {
    const s = state.settings;
    $('#settings-scroll').innerHTML = `
      <div class="set-group"><h3>外观</h3>
        <div class="set-row"><span>深浅色</span><select id="s-mode">
          <option value="system" ${s.mode === 'system' ? 'selected' : ''}>跟随系统</option>
          <option value="light" ${s.mode === 'light' ? 'selected' : ''}>浅色</option>
          <option value="dark" ${s.mode === 'dark' ? 'selected' : ''}>深色</option>
          <option value="scheduled" ${s.mode === 'scheduled' ? 'selected' : ''}>定时深色</option></select></div>
        <div id="s-dark-schedule" style="display:${s.mode === 'scheduled' ? 'block' : 'none'}">
          <div class="set-row"><span>深色开始时间<div class="desc">每天此时自动切换为深色</div></span><input type="time" id="s-dark-start" value="${s.darkStart || '22:00'}"></div>
          <div class="set-row"><span>深色结束时间<div class="desc">支持跨午夜，如 22:00–07:00；起止相同为全天深色</div></span><input type="time" id="s-dark-end" value="${s.darkEnd || '07:00'}"></div>
        </div>
        <div class="theme-grid">${THEMES.map(t => `<button class="theme-option ${s.theme === t.id ? 'sel' : ''}" data-theme-id="${t.id}"><div class="theme-swatch" style="background:${t.color}"></div>${t.name}</button>`).join('')}</div>
      </div>
      <div class="set-group"><h3>触感</h3>
        <div class="set-row"><span>翻页灵敏度<div class="desc">越高页面跟手越快，短滑也更容易翻页；慢拖位置由吸附阈值决定</div></span><span style="display:flex;align-items:center;gap:4px"><input id="s-swipe-val" class="swipe-num" type="number" min="10" max="100" step="1" value="${Math.round((220 - (s.swipeThreshold || 80)) / 2)}">%</span></div>
        <div class="set-row"><input type="range" id="s-swipe" min="10" max="100" step="1" value="${Math.round((220 - (s.swipeThreshold || 80)) / 2)}" style="flex:1;accent-color:var(--primary)"></div>
        <div class="swipe-ticks">${'<i></i>'.repeat(10)}</div>
        <div class="set-row"><span>翻页吸附阈值<div class="desc">跟手拖过屏宽的这个比例，松手即翻页；默认 22%</div></span><span style="display:flex;align-items:center;gap:4px"><input id="s-snap-val" class="swipe-num" type="number" min="10" max="100" step="1" value="${s.snapPercent || 22}">%</span></div>
        <div class="set-row"><input type="range" id="s-snap" min="10" max="100" step="1" value="${s.snapPercent || 22}" style="flex:1;accent-color:var(--primary)"></div>
        <div class="swipe-ticks">${'<i></i>'.repeat(10)}</div>
        <div class="set-row"><span>震动强度<div class="desc">0% 关闭；100% 为最大振幅，以上通过延长时间增强体感</div></span><span style="display:flex;align-items:center;gap:4px"><input id="s-vib-val" class="swipe-num" type="number" min="0" max="200" step="1" value="${s.vibrationStrength ?? 100}">%</span></div>
        <div class="set-row"><input type="range" id="s-vib" min="0" max="200" step="1" value="${s.vibrationStrength ?? 100}" style="flex:1;accent-color:var(--primary)"></div>
        <div class="swipe-ticks">${'<i></i>'.repeat(21)}</div>
        <div class="set-row"><span>翻页震动<div class="desc">滑动翻页或点顶部导航时轻震一下</div></span><button class="mini-btn" id="s-vib-test">测试震动</button></div>
      </div>
      <div class="set-group ai-group"><h3>AI 接入（可选，默认关闭）</h3>
        <div class="set-row"><span>平台<div class="desc">选择后自动填地址和模型，只需粘 Key</div></span>
          <select id="s-ai-preset"><option value="">自定义</option><option value="deepseek">DeepSeek</option><option value="qwen">通义千问</option><option value="kimi">Kimi</option><option value="glm">智谱 GLM</option></select></div>
        <div class="set-row"><span>启用 AI 助手<div class="desc">偏向账单与消费分析，也可回答其他问题；启用后才会联网</div></span>
          <select id="s-ai-on"><option value="0" ${!s.ai.enabled ? 'selected' : ''}>关闭</option><option value="1" ${s.ai.enabled ? 'selected' : ''}>开启</option></select></div>
        <div class="set-row"><span>接口地址</span><input type="text" id="s-ai-url" placeholder="https://api.deepseek.com" value="${esc(s.ai.baseUrl)}"></div>
        <div class="set-row"><span>API Key</span><input type="password" id="s-ai-key" placeholder="sk-..." value="${esc(s.ai.apiKey)}"></div>
        <div class="set-row model-row"><span>模型<div class="desc">输入关键字搜索，点击结果选定；也可以直接填写模型名</div></span><div class="model-picker"><div class="model-input-line"><input type="text" id="s-ai-model" placeholder="输入或搜索模型，如 deepseek-chat" value="${esc(s.ai.model)}" autocomplete="off"><button class="mini-btn" id="s-ai-load-models">获取模型</button></div><div id="s-ai-model-dropdown" class="model-dropdown"></div></div></div>
        <div class="set-row"><span class="desc">兼容 OpenAI /v1/chat/completions；Key 只存本机，AI 总结时会发送账目摘要与近期流水</span><button class="mini-btn" id="s-ai-test">测试连接</button></div>
      </div>
      <div class="set-group ai-group"><h3>外接 STT 语音识别（可选，默认未配置）</h3>
        <div class="set-row"><span>接口地址 / Endpoint<div class="desc">支持 Base URL（自动补 /v1/audio/transcriptions）或完整 …/audio/transcriptions 地址</div></span><input type="text" id="s-stt-url" placeholder="https://api.openai.com/v1" value="${esc(s.stt.baseUrl)}"></div>
        <div class="set-row"><span>API Key<div class="desc">只存本机，不写入 JSON 备份/导出；默认留空，可由库主预置或用户自行填写</div></span><input type="password" id="s-stt-key" placeholder="留空则未配置 STT" value="${esc(s.stt.apiKey)}"></div>
        <div class="set-row"><span>模型<div class="desc">兼容 OpenAI 风格的模型名，如 whisper-1、FunAudioLLM/SenseVoiceSmall</div></span><input type="text" id="s-stt-model" placeholder="whisper-1" value="${esc(s.stt.model)}"></div>
        <div class="set-row"><span>语言（可选）<div class="desc">如 zh、en；留空则不传 language，由服务自动判断</div></span><input type="text" id="s-stt-lang" placeholder="zh" value="${esc(s.stt.language)}"></div>
        <div class="set-row"><span class="desc">外接 STT：录音会发送到上面配置的 STT 服务（OpenAI 风格 POST /audio/transcriptions，multipart：file + model [+ language]，解析返回 JSON.text）；未配置时点麦克风只提示去设置，不会录音或联网；后续库主可内置默认地址/模型/Key 给用户即用</span><button class="mini-btn" id="s-stt-test">检查配置</button></div>
      </div>
      <div class="set-group"><h3>数据</h3>
        <div class="set-row"><span>导出备份（JSON，含全部设置，不含 AI / STT Key）</span><button class="mini-btn" id="s-export">导出</button></div>
        <div class="set-row"><span>导入备份</span><button class="mini-btn" id="s-import">导入</button></div>
        <div class="set-row"><span>导出流水 CSV</span><button class="mini-btn" id="s-csv">导出</button></div>
        <div class="set-row"><span class="danger-text">清空全部数据</span><button class="mini-btn danger-text" id="s-clear">清空</button></div>
      </div>
      <div style="text-align:center;color:var(--text2);font-size:12px;padding:10px 0 20px">数据只保存在本机 · 离线可用 · ${window.APP_VERSION || ''}</div>`;
    $('#s-mode').onchange = (e) => {
      s.mode = e.target.value; save(); applyTheme();
      $('#s-dark-schedule').style.display = s.mode === 'scheduled' ? 'block' : 'none';
    };
    $('#s-dark-start').onchange = (e) => { s.darkStart = e.target.value || '22:00'; save(); applyTheme(); };
    $('#s-dark-end').onchange = (e) => { s.darkEnd = e.target.value || '07:00'; save(); applyTheme(); };
    $$('.theme-option').forEach(b => b.onclick = () => { s.theme = b.dataset.themeId; save(); applyTheme(); renderSettings(); });
    const AI_PRESETS = {
      deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
      qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode', model: 'qwen-plus' },
      kimi: { baseUrl: 'https://api.moonshot.cn', model: 'moonshot-v1-8k' },
      glm: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' }
    };
    $('#s-ai-preset').onchange = (e) => {
      const p = AI_PRESETS[e.target.value];
      if (!p) return;
      s.ai.baseUrl = p.baseUrl; s.ai.model = p.model; save();
      $('#s-ai-url').value = p.baseUrl; $('#s-ai-model').value = p.model;
      toast('已填好地址和模型，粘贴 API Key 即可');
    };
    // 灵敏度百分比 ↔ 滑动距离阈值：100% = 20px 轻滑即翻，10% = 200px
    const p2t = p => 220 - 2 * p;
    $('#s-swipe').oninput = (e) => { const p = +e.target.value; s.swipeThreshold = p2t(p); $('#s-swipe-val').value = p; save(); };
    $('#s-swipe-val').onchange = (e) => {
      let p = Math.round(+e.target.value || 70);
      p = Math.min(100, Math.max(10, p));
      e.target.value = p; $('#s-swipe').value = p;
      s.swipeThreshold = p2t(p); save();
    };
    const setSnapPercent = p => {
      p = Number(p); if (!Number.isFinite(p)) p = 22;
      p = Math.min(100, Math.max(10, Math.round(p)));
      s.snapPercent = p;
      $('#s-snap').value = p; $('#s-snap-val').value = p; save();
    };
    $('#s-snap').oninput = (e) => setSnapPercent(e.target.value);
    $('#s-snap-val').onchange = (e) => setSnapPercent(e.target.value);
    // 震动强度：0% 关闭；1%–100% 调振幅；101%–200% 保持最大振幅并延长震动
    const setVibStrength = p => {
      p = Number(p); if (!Number.isFinite(p)) p = 100;
      p = Math.min(200, Math.max(0, Math.round(p)));
      s.vibrationStrength = p;
      $('#s-vib').value = p; $('#s-vib-val').value = p; save();
    };
    $('#s-vib').oninput = (e) => setVibStrength(e.target.value);
    $('#s-vib-val').onchange = (e) => { setVibStrength(e.target.value); haptic(100); };
    $('#s-vib').onchange = () => haptic(100);
    $('#s-vib-test').onclick = () => {
      const info = [];
      info.push('版本: ' + (window.APP_VERSION || '未知'));
      info.push('原生桥接: ' + (window.Android ? '已注入' : '不存在'));
      info.push('强度设置: ' + (s.vibrationStrength ?? 100) + '%');
      try { info.push('振动马达: ' + (window.Android && Android.vibrateInfo ? Android.vibrateInfo() : '接口未知')); }
      catch (e) { info.push('振动马达: 查询异常'); }
      const vp = vibrationParams(600);
      try {
        if (vp.percent <= 0) info.push('原生振动: 当前为 0%，未执行');
        else if (window.Android && Android.vibrate) {
          const result = Android.vibrate(vp.ms, vp.amplitude);
          info.push('原生振动: ' + (result || '无返回值'));
        } else info.push('原生振动: 无接口');
      }
      catch (e) { info.push('原生振动: 调用异常 ' + e.message); }
      if (vp.percent > 0 && !(window.Android && Android.vibrate)) {
        try {
          if (navigator.vibrate) { const r = navigator.vibrate(vp.ms); info.push('浏览器振动: ' + (r ? '已接受' : '被拒绝')); }
          else info.push('浏览器振动: 不支持');
        } catch (e) { info.push('浏览器振动: 异常'); }
      }
      alert(info.join('\n'));
    };
    $('#s-ai-on').onchange = (e) => { s.ai.enabled = e.target.value === '1'; save(); };
    $('#s-ai-url').onchange = (e) => { s.ai.baseUrl = e.target.value.trim().replace(/\/+$/, ''); save(); };
    $('#s-ai-key').onchange = (e) => { s.ai.apiKey = e.target.value.trim(); save(); };
    const modelInput = $('#s-ai-model'), modelDropdown = $('#s-ai-model-dropdown');
    // 拖动/滑动下拉时不触发选择：移动超过 8px 就标记为滑动，随后的 click 忽略
    let pointerStart = null, pointerMoved = false;
    modelDropdown.addEventListener('pointerdown', (e) => {
      pointerStart = { x: e.clientX, y: e.clientY }; pointerMoved = false;
    }, { passive: true });
    modelDropdown.addEventListener('pointermove', (e) => {
      if (pointerStart && Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y) > 8) pointerMoved = true;
    }, { passive: true });
    modelDropdown.addEventListener('pointercancel', () => { pointerMoved = true; }, { passive: true });
    // 模型列表可能几千条：数据保持完整，DOM 只挂载可视窗口附近约 80 条，固定行高 46px
    const MODEL_ROW_H = 46, MODEL_WINDOW = 80;
    let modelMatches = [], modelTopSpacer = null, modelWin = null, modelBottomSpacer = null, modelWindowStart = -1;
    function renderModelWindow(force) {
      if (!modelWin) return;
      const total = modelMatches.length;
      const start = Math.min(Math.max(0, Math.floor(modelDropdown.scrollTop / MODEL_ROW_H) - 8), Math.max(0, total - MODEL_WINDOW));
      if (!force && start === modelWindowStart) return;
      modelWindowStart = start;
      const end = Math.min(total, start + MODEL_WINDOW);
      modelTopSpacer.style.height = (start * MODEL_ROW_H) + 'px';
      modelBottomSpacer.style.height = ((total - end) * MODEL_ROW_H) + 'px';
      modelWin.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (let i = start; i < end; i++) {
        const name = modelMatches[i];
        const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.title = name;
        b.onclick = () => {
          if (pointerMoved) { pointerMoved = false; return; }
          modelInput.value = name; s.ai.model = name; save();
          modelDropdown.classList.remove('show'); toast('已选择模型：' + name);
        };
        frag.appendChild(b);
      }
      modelWin.appendChild(frag);
    }
    function drawModelOptions(showAll) {
      const q = showAll ? '' : modelInput.value.trim().toLowerCase();
      modelMatches = aiModelOptions.filter(m => String(m).toLowerCase().includes(q));
      modelDropdown.innerHTML = '';
      modelTopSpacer = modelWin = modelBottomSpacer = null; modelWindowStart = -1;
      if (modelMatches.length) {
        modelTopSpacer = document.createElement('div'); modelWin = document.createElement('div'); modelBottomSpacer = document.createElement('div');
        modelDropdown.appendChild(modelTopSpacer); modelDropdown.appendChild(modelWin); modelDropdown.appendChild(modelBottomSpacer);
      } else {
        const empty = document.createElement('div'); empty.className = 'model-empty';
        empty.textContent = aiModelOptions.length ? '没有匹配的模型，继续输入可直接使用自定义模型名' : '先点“获取模型”，或直接在输入框填写模型名';
        modelDropdown.appendChild(empty);
      }
      modelDropdown.classList.add('show');
      modelDropdown.scrollTop = 0;
      renderModelWindow(true);
    }
    modelDropdown.onscroll = () => renderModelWindow(false);
    modelInput.onfocus = drawModelOptions;
    modelInput.onclick = () => drawModelOptions();
    modelInput.oninput = () => { s.ai.model = modelInput.value.trim(); save(); drawModelOptions(); };
    $('#s-ai-load-models').onclick = async () => {
      // 以输入框当前值为准，避免修改地址后还没失焦就获取旧配置
      s.ai.baseUrl = $('#s-ai-url').value.trim().replace(/\/+$/, '');
      s.ai.apiKey = $('#s-ai-key').value.trim();
      s.ai.model = modelInput.value.trim(); save();
      const btn = $('#s-ai-load-models'); btn.disabled = true; btn.textContent = '获取中…';
      try {
        const models = await fetchAiModels();
        if (!models.length) { toast('平台没有返回模型列表，可继续手动填写'); return; }
        aiModelOptions = models; modelInput.focus(); modelInput.select(); drawModelOptions(true);
        toast(`已获取 ${models.length} 个模型，输入关键字即可搜索`);
      } catch (e) { toast('获取模型失败：' + aiErrText(e)); }
      finally { btn.disabled = false; btn.textContent = '获取模型'; }
    };
    $('#s-ai-test').onclick = testAi;
    $('#s-stt-url').onchange = (e) => { s.stt.baseUrl = e.target.value.trim().replace(/\/+$/, ''); e.target.value = s.stt.baseUrl; save(); };
    $('#s-stt-key').onchange = (e) => { s.stt.apiKey = e.target.value.trim(); save(); };
    $('#s-stt-model').onchange = (e) => { s.stt.model = e.target.value.trim(); save(); };
    $('#s-stt-lang').onchange = (e) => { s.stt.language = e.target.value.trim(); save(); };
    $('#s-stt-test').onclick = () => {
      const cfg = {
        baseUrl: ($('#s-stt-url').value || '').trim(),
        apiKey: ($('#s-stt-key').value || '').trim(),
        model: ($('#s-stt-model').value || '').trim(),
        language: ($('#s-stt-lang').value || '').trim()
      };
      const v = sttValidateConfig(cfg);
      toast(v.ok ? 'STT 配置已完整，可以点麦克风录音（真实识别需联网到所填服务）' : v.message);
    };
    $('#s-export').onclick = exportJson;
    $('#s-import').onclick = importJson;
    $('#s-csv').onclick = exportCsv;
    $('#s-clear').onclick = () => {
      if (confirm('确定清空全部数据？流水、子账本、聊天记录都会删除，且无法恢复。建议先导出备份。')) {
        if (confirm('再确认一次：真的要清空吗？')) {
          (async () => {
            await clearImageStore();
            state = defaultState(); normalizeState(); resetUiForDataChange(); save();
            applyTheme(); renderChat(); renderSettings(); renderPendingImages(); syncSendBtn();
            toast('已清空');
          })();
        }
      }
    };
  }
