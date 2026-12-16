/* Rise — dashboard page: comparison slider, live data, verified gallery. */
(function () {
  'use strict';
  const { $, esc, C, liveData, fmtBytes, ago, Account } = window.Raise;

  /* ── comparison: the same real clip, original (after) over a compressed copy (before) ──
     Both load only when the section comes into view, play together and stay in step. */
  function compareVideos() {
    const a = $('#va'), b = $('#vb'), box = $('#cmp');
    if (!a || !b) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = () => {
      [a, b].forEach((v) => { v.preload = 'auto'; v.load(); });
      if (still) return; // posters only
      Promise.all([a, b].map((v) => v.play()?.catch(() => {}))).then(() => {
        // keep the compressed copy on the original's clock
        a.addEventListener('timeupdate', () => { if (Math.abs(b.currentTime - a.currentTime) > 0.08) b.currentTime = a.currentTime; });
      });
    };
    if (!('IntersectionObserver' in window)) return start();
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (e.isIntersecting && !box.dataset.loaded) { box.dataset.loaded = '1'; start(); }
        else if (box.dataset.loaded && !still) [a, b].forEach((v) => (e.isIntersecting ? v.play()?.catch(() => {}) : v.pause()));
      });
    }, { rootMargin: '200px 0px' });
    io.observe(box);
  }
  function slider() {
    const box = $('#cmp'); if (!box) return;
    const set = (pct) => { pct = Math.max(0, Math.min(100, pct)); box.style.setProperty('--x', pct + '%'); box.setAttribute('aria-valuenow', Math.round(pct)); };
    const fromEvt = (e) => { const r = box.getBoundingClientRect(); set(((e.clientX - r.left) / r.width) * 100); };
    let drag = false;
    box.addEventListener('pointerdown', (e) => { drag = true; box.setPointerCapture(e.pointerId); fromEvt(e); });
    box.addEventListener('pointermove', (e) => drag && fromEvt(e));
    box.addEventListener('pointerup', () => (drag = false));
    box.addEventListener('keydown', (e) => { const v = parseFloat(box.style.getPropertyValue('--x')) || 50; if (e.key === 'ArrowLeft') set(v - 4); if (e.key === 'ArrowRight') set(v + 4); });
  }

  /* ── live ── */
  async function paintLive() {
    if (!$('[data-s=videos]')) return; // the home page no longer carries the activity panel
    const d = await liveData();
    $('[data-s=videos]').textContent = (d.videos || 0).toLocaleString('en-US');
    $('[data-s=bytes]').textContent = fmtBytes(d.bytes || 0);
    $('[data-s=members]').textContent = (d.members || 0).toLocaleString('en-US');
    if (d.source === 'device') {
      $('#live-title').textContent = 'Your Rise activity';
      $('#live-note').textContent = 'Counted on this device · updates every 20s. Connect a stats endpoint in config.js for site-wide numbers.';
      $('#feed-sub').textContent = 'Your recent optimizations on this device.';
    }
    const feed = $('#feed');
    const items = (d.activity || []).slice(0, 12);
    feed.innerHTML = items.length ? items.map((x) => `<div class="feed-item"><span class="av">${esc((x.name || '?')[0].toUpperCase())}</span><span><b>${esc(x.name)}</b> <span class="muted">optimized a video</span></span><span class="t">${ago(x.ts)}</span></div>`).join('')
      : `<div class="empty">No activity yet — <a href="optimizer.html" style="color:var(--accent-2)">optimize your first video</a>.</div>`;
  }

  /* ── verified gallery (public TikTok oEmbed) ── */
  async function paintVerified() {
    const grid = $('#vgrid');
    if (!C.verified.length) { $('#verified-sec').hidden = true; return; }
    $('#verified-sec').hidden = false;
    grid.innerHTML = C.verified.map(() => '<div class="card vcard"><div class="thumb"></div><div class="meta"><span class="dim">Loading…</span></div></div>').join('');
    const cards = [...grid.children];
    C.verified.forEach(async (url, i) => {
      try {
        const r = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(url));
        const j = await r.json();
        cards[i].innerHTML = `<div class="thumb" style="background-image:url('${esc(j.thumbnail_url)}')"><span>Rise verified</span></div><div class="meta"><b>@${esc(j.author_unique_id || j.author_name)}</b><span class="muted">${esc((j.title || '').slice(0, 80))}</span><a href="${esc(url)}" target="_blank" rel="noopener">Open on TikTok ↗</a></div>`;
      } catch { cards[i].querySelector('.meta').innerHTML = `<a href="${esc(url)}" target="_blank" rel="noopener">Open on TikTok ↗</a>`; }
    });
  }

  /* ── magnifier: with a mouse, a lens shows the side under the cursor at 2.4× ── */
  function lens() {
    const box = $('#cmp'), a = $('#va'), b = $('#vb');
    if (!box || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const SIZE = 170, ZOOM = 2.4, dpr = Math.min(devicePixelRatio || 1, 2);
    const c = document.createElement('canvas');
    c.className = 'lens'; c.width = c.height = SIZE * dpr; c.style.width = c.style.height = SIZE + 'px';
    box.appendChild(c);
    const ctx = c.getContext('2d');
    let pos = null, raf = 0, dragging = false;
    const draw = () => {
      raf = 0;
      if (!pos) return;
      const r = box.getBoundingClientRect();
      const split = (parseFloat(box.style.getPropertyValue('--x')) || 50) / 100 * r.width;
      const v = pos.x < split ? b : a;
      if (!v.videoWidth) { c.classList.remove('on'); return; }
      // the clip fills the box (cover, same aspect), so box space maps linearly onto video space
      const k = v.videoWidth / r.width, span = SIZE / ZOOM * k;
      ctx.save(); ctx.clearRect(0, 0, c.width, c.height);
      ctx.beginPath(); ctx.arc(c.width / 2, c.height / 2, c.width / 2, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(v, pos.x * k - span / 2, pos.y * k - span / 2, span, span, 0, 0, c.width, c.height);
      ctx.restore();
      c.style.left = pos.x + 'px'; c.style.top = pos.y + 'px';
      c.classList.add('on');
      if (!v.paused) raf = requestAnimationFrame(draw);
    };
    box.addEventListener('pointerdown', () => { dragging = true; c.classList.remove('on'); });
    addEventListener('pointerup', () => (dragging = false));
    box.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || dragging) return;
      const r = box.getBoundingClientRect();
      pos = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (!raf) raf = requestAnimationFrame(draw);
    });
    box.addEventListener('pointerleave', () => { pos = null; c.classList.remove('on'); cancelAnimationFrame(raf); raf = 0; });
  }

  compareVideos(); slider(); lens();
  paintLive(); setInterval(paintLive, 20000); Raise.onAccount(paintLive);
  paintVerified();
})();
