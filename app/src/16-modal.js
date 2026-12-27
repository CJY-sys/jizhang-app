  // ---------- 弹层 ----------
  function openModal(html) { $('#modal-root').innerHTML = html; $('.modal-mask').addEventListener('click', (e) => { if (e.target.classList.contains('modal-mask')) closeModal(); }); }
  function closeModal() {
    const mask = $('.modal-mask');
    if (!mask) { $('#modal-root').innerHTML = ''; return; }
    mask.classList.add('closing');
    setTimeout(() => { $('#modal-root').innerHTML = ''; }, 190);
  }
