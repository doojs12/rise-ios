/* Rise — the glass metric cards: LED-dot numbers, the gauge's tick marks, and the one-time entrance. */
(function () {
  'use strict';
  const sec = document.querySelector('.rp');
  if (!sec) return;

  // 7-row bitmap glyphs, drawn as filled circles (the LED-dot type)
  const G = {
    0: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'], 1: ['010', '110', '010', '010', '010', '010', '111'],
    2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], 3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
    4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], 5: ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
    6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'], 7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
    8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], 9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
    '.': ['0', '0', '0', '0', '0', '0', '1'],
  };
  const NS = 'http://www.w3.org/2000/svg';
  sec.querySelectorAll('[data-dots]').forEach((el) => {
    const r = el.closest('.metric--context') ? 2.32 : 2.05, pitchX = 5, pitchY = 4, gap = 1;
    let x = 0; const svg = document.createElementNS(NS, 'svg');
    for (const ch of el.dataset.dots) {
      const g = G[ch]; if (!g) continue;
      g.forEach((row, y) => [...row].forEach((b, col) => {
        if (b !== '1') return;
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', x + col * pitchX + 1.55); c.setAttribute('cy', y * pitchY + 1.55); c.setAttribute('r', r);
        svg.appendChild(c);
      }));
      x += g[0].length * pitchX + gap * pitchX;
    }
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, x - gap * pitchX)} 28`); svg.setAttribute('class', 'dot-svg'); svg.setAttribute('aria-hidden', 'true');
    el.setAttribute('aria-label', el.dataset.dots); el.appendChild(svg);
  });

  // the gauge: 23 ticks from 190° in 5° steps, every fifth one longer
  const ticks = sec.querySelector('.gauge-ticks');
  if (ticks) for (let i = 0; i <= 22; i++) {
    const a = (190 + i * 5) * Math.PI / 180, outer = 142, inner = i % 5 === 0 ? 129 : 133;
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', 163 + Math.cos(a) * inner); l.setAttribute('y1', 163 + Math.sin(a) * inner);
    l.setAttribute('x2', 163 + Math.cos(a) * outer); l.setAttribute('y2', 163 + Math.sin(a) * outer);
    l.setAttribute('class', 'tick'); l.setAttribute('stroke-width', i % 5 === 0 ? 1.5 : 1);
    ticks.appendChild(l);
  }

  // the clips load when the section comes near and play only while it is on screen;
  // phones show each clip's still instead (perf.css), so they never load a video at all
  const still = matchMedia('(prefers-reduced-motion: reduce), (max-width: 767px)').matches;
  sec.classList.add('go');
  if (still) return;
  const vids = [...sec.querySelectorAll('.card__media')];
  const play = (on) => vids.forEach((v) => {
    if (on && v.dataset.src) { v.src = v.dataset.src; v.removeAttribute('data-src'); }
    if (on) v.play()?.catch(() => {}); else if (!v.dataset.src) v.pause();
  });
  if (!('IntersectionObserver' in window)) return play(true);
  new IntersectionObserver((en) => play(en[0].isIntersecting), { rootMargin: '200px 0px' }).observe(sec);
})();
