  // ---------- Toast ----------
  let toastTimer;
  function toast(text, undoFn) {
    const t = $('#toast');
    t.innerHTML = esc(text) + (undoFn ? '<button id="toast-undo">撤销</button>' : '');
    t.classList.add('show');
    if (undoFn) $('#toast-undo').onclick = () => { undoFn(); t.classList.remove('show'); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), undoFn ? 5000 : 2200);
  }
