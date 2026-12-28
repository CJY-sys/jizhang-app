  // ---------- 备份 ----------
  // bom：仅 CSV 需要（Excel 识别中文）；JSON 不能带 BOM，否则导入解析失败
  function downloadFile(name, content, mime, bom) {
    const data = (bom ? '\ufeff' : '') + content;
    if (window.Android && Android.saveFile) {
      const b64 = btoa(unescape(encodeURIComponent(data)));
      try { toast(Android.saveFile(name, b64)); return; } catch (e) { }
    }
    const blob = new Blob([data], { type: mime || 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('已导出');
  }
  // 备份用设置副本：AI / STT 的 API Key 都不随备份落盘/外发
  function backupSafeSettings(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const ai = Object.assign({}, s.ai && typeof s.ai === 'object' && !Array.isArray(s.ai) ? s.ai : {}, { apiKey: '' });
    const stt = Object.assign({}, s.stt && typeof s.stt === 'object' && !Array.isArray(s.stt) ? s.stt : {}, { apiKey: '' });
    return Object.assign({}, s, { ai, stt });
  }
  // 导出含聊天图片（存在 IndexedDB 里），导入时原样写回
  async function exportJson() {
    const media = await exportChatImages();
    // API Key 不随备份落盘/外发；导入时若备份里没有 Key，会保留本机已有的 Key
    const safeSettings = backupSafeSettings(state.settings);
    downloadFile(`记账备份_${todayStr()}.json`, JSON.stringify(Object.assign({}, state, { settings: safeSettings, media }), null, 2));
  }
  // CSV 文本单元格：统一加引号并转义引号；用户可写内容以 = + - @ 或制表/换行开头时前置单引号，防 Excel 公式注入
  function csvText(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  // 金额由程序生成（负数支出以 - 开头），保持纯数值，不做公式前缀
  function csvNumber(v) { return '"' + String(v ?? '').replace(/"/g, '""') + '"'; }
  function buildCsv(records, ledgers, nameOf) {
    const rows = [['日期', '类型', '大类', '子账本', '金额', '备注'].map(csvText).join(',')];
    const sorted = [...records].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    for (const r of sorted) {
      const l = ledgers.find(x => x.id === r.ledgerId);
      const amount = (r.type === 'income' ? '' : '-') + money(r.amount);
      rows.push([
        csvText(r.date),
        csvText(r.type === 'income' ? '收入' : '支出'),
        csvText(r.type === 'income' ? (r.incomeCat || '其他') : nameOf(r.categoryId)),
        csvText(l ? nameOf(l.categoryId) : ''),
        csvNumber(amount),
        csvText(r.note || '')
      ].join(','));
    }
    return rows.join('\r\n');
  }
  function exportCsv() {
    downloadFile(`记账流水_${todayStr()}.csv`, buildCsv(state.records, state.ledgers, catName), 'text/csv', true);
  }
  function importJson() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        (async () => {
          let data;
          try {
            // 兼容旧版带 BOM 头的备份文件
            data = JSON.parse(String(rd.result).replace(/^\uFEFF/, ''));
            if (!data || typeof data !== 'object' || !Array.isArray(data.records) || !data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) throw new Error('bad');
          } catch (e) { toast('备份文件格式不对'); return; }
          if (!confirm(`备份包含 ${data.records.length} 条流水，导入会覆盖当前数据，确定吗？`)) return;

          const prevState = state;
          let oldMedia = {};
          try { oldMedia = await exportChatImages(); } catch (e) { }
          try {
            const clean = Object.assign({}, data); delete clean.media;
            const localKey = prevState.settings?.ai?.apiKey || '';
            const localSttKey = prevState.settings?.stt?.apiKey || '';
            state = clean;
            // 新版备份默认不带 Key；本机已有 Key 时保留，避免导出/导入后要重新填
            if (!state.settings.ai || typeof state.settings.ai !== 'object' || Array.isArray(state.settings.ai)) state.settings.ai = {};
            if (!state.settings.ai.apiKey && localKey) state.settings.ai.apiKey = localKey;
            if (!state.settings.stt || typeof state.settings.stt !== 'object' || Array.isArray(state.settings.stt)) state.settings.stt = {};
            if (!state.settings.stt.apiKey && localSttKey) state.settings.stt.apiKey = localSttKey;
            // 先在内存里完整校验/规范化，再动本机数据与图片库
            const report = normalizeState();
            // 清空本机图片库，再按备份恢复；旧版备份（图片直存在消息里）由迁移逻辑转存
            await clearImageStore();
            await importChatImages(data.media);
            await migrateChatImages();
            resetUiForDataChange();
            if (!save()) throw new Error('save');
            applyTheme(); renderChat(); renderSettings(); renderPendingImages(); syncSendBtn();
            toast(report.droppedRecords ? `导入成功（已忽略 ${report.droppedRecords} 条无效流水）` : '导入成功');
          } catch (e) {
            // 任一步失败都恢复导入前的内存数据、图片库与本地存储
            state = prevState;
            try { await clearImageStore(); await importChatImages(oldMedia); } catch (e2) { }
            try { save(); } catch (e3) { }
            resetUiForDataChange(); applyTheme(); renderChat(); renderSettings(); renderPendingImages(); syncSendBtn();
            toast('导入失败，已保留原数据');
          }
        })();
      };
      rd.readAsText(f);
    };
    inp.click();
  }
