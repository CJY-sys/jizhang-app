  // ---------- 聊天消息长按复制 ----------
  function copyText(t) {
    if (!t) return;
    // 原生剪贴板最可靠；浏览器预览走 execCommand / clipboard
    try { if (window.Android && Android.copyText) { Android.copyText(t); toast('已复制'); return; } } catch (e) {}
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    if (ok) { toast('已复制'); return; }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(t).then(() => toast('已复制')).catch(() => toast('复制失败'));
    } else toast('复制失败');
  }
  let pressTimer = null;
  function bindLongPress(listEl) {
    const start = (e) => {
      const msg = e.target.closest('.msg');
      if (!msg) return;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => copyText(msg.innerText.trim()), 500);
    };
    const cancel = () => clearTimeout(pressTimer);
    listEl.addEventListener('touchstart', start, { passive: true });
    listEl.addEventListener('touchend', cancel, { passive: true });
    listEl.addEventListener('touchcancel', cancel, { passive: true });
    listEl.addEventListener('touchmove', cancel, { passive: true });
    listEl.addEventListener('mousedown', start);
    listEl.addEventListener('mouseup', cancel);
    listEl.addEventListener('mouseleave', cancel);
  }
  bindLongPress($('#chat-list'));
