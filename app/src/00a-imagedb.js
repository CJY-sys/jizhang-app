  // ---------- 图片存储：IndexedDB（localStorage 只存图片 id，避开 5MB 上限） ----------
  // 聊天图片的 dataURL 存 IndexedDB；消息里只保留 imageIds。旧版本直存 dataURL 的消息启动时自动迁移。
  const IMAGE_DB_NAME = 'ledgerAppMedia', IMAGE_STORE = 'images';
  // 内存缓存有上限：按字符数估算约 8–16MB，超出按最近最少使用淘汰（原 12M 字符，调低以减少图片常驻内存）。
  // 只缓存当前可视区附近加载过的图片；离屏 DOM 会释放 src，避免历史图片全部驻留内存。
  const IMAGE_CACHE_MAX_CHARS = 8 * 1024 * 1024;
  const imageCache = new Map();   // id -> dataURL（Map 的插入顺序即 LRU 顺序）
  let imageCacheChars = 0;
  let imageDb = null;             // IndexedDB 句柄；不可用时为 null，自动降级为 dataURL 直存

  function cacheGet(id) {
    if (!imageCache.has(id)) return null;
    const data = imageCache.get(id);
    imageCache.delete(id); imageCache.set(id, data);
    return data;
  }
  function cacheSet(id, data) {
    if (!data) return;
    if (imageCache.has(id)) { imageCacheChars -= (imageCache.get(id) || '').length; imageCache.delete(id); }
    imageCache.set(id, data); imageCacheChars += data.length;
    while (imageCacheChars > IMAGE_CACHE_MAX_CHARS && imageCache.size > 1) {
      const oldest = imageCache.keys().next().value;
      imageCacheChars -= (imageCache.get(oldest) || '').length;
      imageCache.delete(oldest);
    }
  }
  function cacheDelete(id) {
    if (!imageCache.has(id)) return;
    imageCacheChars -= (imageCache.get(id) || '').length;
    imageCache.delete(id);
    if (imageCacheChars < 0) imageCacheChars = 0;
  }
  function cacheClear() { imageCache.clear(); imageCacheChars = 0; }

  function initImageStore() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(false); return; }
      let req;
      try { req = indexedDB.open(IMAGE_DB_NAME, 1); } catch (e) { resolve(false); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IMAGE_STORE)) db.createObjectStore(IMAGE_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => { imageDb = req.result; resolve(true); };
      req.onerror = () => { imageDb = null; resolve(false); };
      req.onblocked = () => { imageDb = null; resolve(false); };
    });
  }
  function idbRun(mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = imageDb.transaction(IMAGE_STORE, mode);
      const store = tx.objectStore(IMAGE_STORE);
      const result = fn(store);
      tx.oncomplete = () => resolve(result && result.result !== undefined ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  // 保存一张图片，返回 id；IndexedDB 不可用或写入失败时返回 null（调用方降级直存 dataURL）
  async function putImage(dataUrl) {
    if (!imageDb) return null;
    const id = 'im' + uid();
    try { await idbRun('readwrite', s => s.put({ id, data: dataUrl })); cacheSet(id, dataUrl); return id; }
    catch (e) { return null; }
  }
  async function getImage(id) {
    const cached = cacheGet(id);
    if (cached) return cached;
    if (!imageDb) return null;
    try {
      const rec = await idbRun('readonly', s => s.get(id));
      if (rec && rec.data) { cacheSet(id, rec.data); return rec.data; }
    } catch (e) { }
    return null;
  }
  async function deleteImages(ids) {
    if (!imageDb || !ids.length) return;
    ids.forEach(id => cacheDelete(id));
    try { await idbRun('readwrite', s => ids.forEach(id => s.delete(id))); } catch (e) { }
  }
  async function clearImageStore() {
    cacheClear();
    if (!imageDb) return;
    try { await idbRun('readwrite', s => s.clear()); } catch (e) { }
  }
  // 批量保存图片：返回写入成功的 id 数组，以及写失败需降级直存的 dataURL
  async function storeChatImages(dataUrls) {
    const imageIds = [], fallbackImages = [];
    for (const d of dataUrls) {
      const id = await putImage(d);
      if (id) imageIds.push(id); else fallbackImages.push(d);
    }
    return { imageIds, fallbackImages };
  }
  // 旧版本（dataURL 直存 localStorage）的聊天图片一次性迁移到 IndexedDB
  async function migrateChatImages() {
    if (!imageDb) return;
    let changed = false;
    for (const m of state.chat) {
      if (m.images && m.images.length) {
        const { imageIds, fallbackImages } = await storeChatImages(m.images);
        m.imageIds = (m.imageIds || []).concat(imageIds);
        m.images = fallbackImages.length ? fallbackImages : null;
        changed = true;
      }
    }
    if (changed) save();
    await gcChatImages();
  }
  // 回收不再被任何聊天消息引用的图片（消息超过 300 条被裁、撤销等）
  async function gcChatImages() {
    if (!imageDb) return;
    const used = new Set();
    for (const m of state.chat) (m.imageIds || []).forEach(id => used.add(id));
    try {
      const keys = await idbRun('readonly', s => s.getAllKeys());
      const unused = (keys || []).filter(k => !used.has(k));
      if (unused.length) await deleteImages(unused);
    } catch (e) { }
    for (const id of [...imageCache.keys()]) if (!used.has(id)) cacheDelete(id);
  }
  // 备份用：导出所有被引用的图片 { id: dataURL }
  async function exportChatImages() {
    const media = {}, ids = new Set();
    for (const m of state.chat) (m.imageIds || []).forEach(id => ids.add(id));
    for (const id of ids) { const d = await getImage(id); if (d) media[id] = d; }
    return media;
  }
  // 备份用：把 { id: dataURL } 写回 IndexedDB
  async function importChatImages(media) {
    if (!imageDb || !media || typeof media !== 'object') return;
    for (const [id, d] of Object.entries(media)) {
      if (!/^data:image\//.test(d)) continue;
      try { await idbRun('readwrite', s => s.put({ id, data: d })); cacheSet(id, d); } catch (e) { }
    }
  }
