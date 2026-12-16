/* Rise — edit the site's texts in place. Loaded by app.js only for an admin on a page opened with ?edit.
   Click any text, type, press Enter. "Save" stores the changes for the language you are viewing;
   every visitor then sees them. The original text stays the key, so a change can always be undone
   from the dashboard (Content → Changed texts). */
(function () {
  'use strict';
  const { $, API, C, LANG, toast, BASE, applyTexts } = window.Raise;
  const t = (en, ar) => (LANG === 'ar' ? ar : en);
  const changes = {};
  let current = null;

  document.documentElement.classList.add('rise-editing');
  document.body.insertAdjacentHTML('beforeend', `<div class="ed-bar" data-noedit dir="${LANG === 'ar' ? 'rtl' : 'ltr'}">
    <span class="ed-dot"></span>
    <span class="ed-t"><b>${t('Editing texts', 'وضع تعديل النصوص')}</b><small>${t('Click any text, type, press Enter', 'اضغط على أي نص، عدّله، واضغط Enter')} · ${t('English version', 'النسخة العربية')}</small></span>
    <span class="ed-n" data-n>0</span>
    <button type="button" class="ed-btn ghost" data-lang>${LANG === 'ar' ? 'EN' : 'ع'}</button>
    <button type="button" class="ed-btn ghost" data-exit>${t('Exit', 'خروج')}</button>
    <button type="button" class="ed-btn" data-save disabled>${t('Save & publish', 'احفظ وانشر')}</button>
  </div>`);
  const bar = $('.ed-bar'), count = $('[data-n]', bar), save = $('[data-save]', bar);

  // the text node under the pointer, and the element that holds only it
  function target(e) {
    let node = null;
    if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(e.clientX, e.clientY); node = p && p.offsetNode; }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(e.clientX, e.clientY); node = r && r.startContainer; }
    if (!node || node.nodeType !== 3 || !node.nodeValue.trim()) {
      // clicked padding or an icon: use the element's own single text, if it has one
      const el = e.target.closest('*');
      const texts = el ? [...el.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim()) : [];
      if (texts.length !== 1) return null;
      node = texts[0];
    }
    if (node.parentElement.closest('[data-noedit],script,style,svg,input,textarea,select')) return null;
    let el = node.parentElement;
    const others = [...el.childNodes].some((n) => n !== node && (n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim())));
    if (others) { // text sits beside a link or icon: give just this run of text its own box
      const span = document.createElement('span'); span.dataset.edWrap = '';
      node.parentNode.insertBefore(span, node); span.appendChild(node); el = span;
    }
    el._edKey = el._edKey || BASE.get(node) || node.nodeValue.trim();
    return el;
  }

  function finish(el) {
    if (!el) return;
    el.removeAttribute('contenteditable');
    el.classList.remove('ed-on');
    const now = el.textContent.replace(/\s+/g, ' ').trim(), key = el._edKey;
    if (!now) { el.textContent = (C.texts[LANG] && C.texts[LANG][key]) || key; return; } // never save an empty text
    const saved = (C.texts[LANG] && C.texts[LANG][key]) || key;
    if (now === saved) { delete changes[key]; el.classList.toggle('ed-changed', now !== key); }
    else { changes[key] = now === key ? null : now; el.classList.add('ed-changed'); }
    const n = Object.keys(changes).length;
    count.textContent = n; save.disabled = !n; bar.classList.toggle('dirty', n > 0);
    current = null;
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('.ed-bar')) return;
    if (current && current.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    finish(current);
    const el = target(e); if (!el) return;
    current = el;
    try { el.contentEditable = 'plaintext-only'; } catch { el.contentEditable = 'true'; }
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    el.classList.add('ed-on');
    el.focus();
    const sel = getSelection(), r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r);
  }, true);
  // keep links, buttons and forms quiet while editing
  ['submit', 'pointerup', 'mouseup'].forEach((ev) => document.addEventListener(ev, (e) => { if (!e.target.closest('.ed-bar') && ev === 'submit') e.preventDefault(); }, true));
  document.addEventListener('keydown', (e) => {
    if (!current) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const el = current; finish(el); el.blur(); }
    if (e.key === 'Escape') { const el = current; el.textContent = (C.texts[LANG] && C.texts[LANG][el._edKey]) || el._edKey; finish(el); el.blur(); }
  }, true);

  save.addEventListener('click', async () => {
    finish(current);
    const p = { ...changes }; if (!Object.keys(p).length) return;
    save.disabled = true;
    try {
      const texts = await API.rpc('admin_texts_save', { p_lang: LANG, p });
      C.texts = texts;
      try { const c = JSON.parse(localStorage.getItem('rise.public.v1')); if (c) { c.settings.texts = texts; localStorage.setItem('rise.public.v1', JSON.stringify(c)); } } catch {}
      Object.keys(changes).forEach((k) => delete changes[k]);
      count.textContent = 0; bar.classList.remove('dirty');
      applyTexts();
      toast(t('Saved — every visitor sees the new texts now', 'انحفظ — كل الزوار يشوفون النصوص الجديدة الحين'), 3500);
    } catch (err) { toast(err.message, 4500); save.disabled = false; }
  });
  const leave = (url) => { if (Object.keys(changes).length && !confirm(t('Leave without saving?', 'تطلع بدون حفظ؟'))) return; location.href = url; };
  $('[data-exit]', bar).addEventListener('click', () => leave(location.pathname));
  $('[data-lang]', bar).addEventListener('click', () => { try { localStorage.setItem('raise.lang', LANG === 'ar' ? 'en' : 'ar'); } catch {} leave(location.pathname + '?edit'); });
  window.addEventListener('beforeunload', (e) => { if (Object.keys(changes).length) { e.preventDefault(); e.returnValue = ''; } });
})();
