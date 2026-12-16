/* Rise Admin — the dashboard. Every read and write goes through the admin_* database functions,
   which check on the server that the signed-in account is an admin. */
(function () {
  'use strict';
  // the dark ground of the dune theme (dune.css); the dashboard skips the clip, it is a work screen
  if (!document.querySelector('.dune')) document.body.insertAdjacentHTML('afterbegin', '<div class="dune still" aria-hidden="true"></div>');
  const C = window.RAISE_CONFIG || {}, API = window.RiseAPI;

  /* ── language: follows the site's toggle ── */
  const QS = new URLSearchParams(location.search);
  if (QS.get('lang') === 'ar' || QS.get('lang') === 'en') { try { localStorage.setItem('raise.lang', QS.get('lang')); } catch {} }
  const LANG = (() => { try { const s = localStorage.getItem('raise.lang'); if (s === 'ar' || s === 'en') return s; } catch {} return /^ar\b/i.test(navigator.language || '') ? 'ar' : 'en'; })();
  document.documentElement.lang = LANG; document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  const t = (en, ar) => (LANG === 'ar' ? ar : en);
  const LOC = LANG === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US';

  /* ── helpers ── */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => (+n || 0).toLocaleString(LOC);
  // values with units stay in left-to-right order inside Arabic sentences
  const ltr = (x) => '⁦' + x + '⁩';
  const money = (n) => ltr('$' + (+n || 0).toLocaleString(LOC, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const bytes = (b) => { b = +b || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } return ltr((i ? b.toFixed(b < 10 ? 1 : 0) : b) + ' ' + u[i]); };
  const date = (d) => (d ? new Date(d).toLocaleDateString(LOC, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const ago = (d) => {
    if (!d) return t('never', 'أبد');
    const s = (Date.now() - new Date(d)) / 1000;
    if (s < 60) return t('just now', 'الحين');
    if (s < 3600) return t(`${Math.floor(s / 60)}m ago`, `قبل ${Math.floor(s / 60)} د`);
    if (s < 86400) return t(`${Math.floor(s / 3600)}h ago`, `قبل ${Math.floor(s / 3600)} س`);
    return t(`${Math.floor(s / 86400)}d ago`, `قبل ${Math.floor(s / 86400)} يوم`);
  };
  function toast(msg, ms = 2800) { const el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), ms); }
  const rpc = (fn, args) => API.rpc(fn, args);
  async function busy(btn, fn) {
    if (btn) { btn.disabled = true; btn.classList.add('is-busy'); }
    try { return await fn(); } catch (e) { toast(e.message || String(e), 4500); throw e; }
    finally { if (btn) { btn.disabled = false; btn.classList.remove('is-busy'); } }
  }

  const svg = (d, w = 1.6) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    overview: svg('<rect x="3" y="3" width="7.5" height="9" rx="2"/><rect x="13.5" y="3" width="7.5" height="5" rx="2"/><rect x="13.5" y="11" width="7.5" height="10" rx="2"/><rect x="3" y="15" width="7.5" height="6" rx="2"/>'),
    users: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 20a6.5 6.5 0 0 0-3-5.5"/>'),
    payments: svg('<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6.5 15h4"/>'),
    settings: svg('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
    server: svg('<rect x="3" y="3.5" width="18" height="7" rx="2"/><rect x="3" y="13.5" width="18" height="7" rx="2"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/>', 1.7),
    refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>'),
    site: svg('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>'),
    out: svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    copy: svg('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
    check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 2),
    chev: svg('<path d="m9 6 6 6-6 6"/>', 1.8),
    bolt: svg('<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>'),
    trash: svg('<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l1 12a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2l1-12"/>'),
    rocket: svg('<path d="M12 15c-2 0-3-1-3-3 0-4 3-8.5 8.5-9-.5 5.5-5 9-8.5 9"/><path d="M9 12H5.5l2.5-3.5h3.5M12 15v3.5L15.5 16v-3.5M6 18c-1 1-1.5 2.5-1.5 2.5S6 20 7 19"/>'),
    pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>', 1.8),
    shield: svg('<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/>'),
    theme: '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg><svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>',
    lang: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.8 3.5 5.8 3.5 9s-1 6.2-3.5 9c-2.5-2.8-3.5-5.8-3.5-9S9.5 5.8 12 3"/>')
  };
  const LOGO = '<img class="mark wm" src="assets/rise-wordmark.png" alt="" width="1992" height="546">';

  const TABS = [
    ['overview', t('Overview', 'نظرة عامة'), I.overview],
    ['users', t('Members', 'الأعضاء'), I.users],
    ['payments', t('Payments', 'الدفع'), I.payments],
    ['referrals', t('Referrals', 'الإحالات'), svg('<path d="M20 12v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8"/><rect x="2.5" y="7.5" width="19" height="4.5" rx="1"/><path d="M12 21V7.5M12 7.5c-1.5-3.5-5.5-4-5.5-1.5S10 7.5 12 7.5Zm0 0c1.5-3.5 5.5-4 5.5-1.5S14 7.5 12 7.5Z"/>')],
    ['content', t('Content', 'المحتوى'), I.pen],
    ['settings', t('Site', 'الموقع'), I.settings],
    ['server', t('Server', 'السيرفر'), I.server]
  ];
  const TITLES = {
    overview: [t('Overview', 'نظرة عامة'), t('How Rise is doing right now', 'وش صاير في رايز الحين')],
    users: [t('Users', 'المستخدمين'), t('Plans, credits and access for every account', 'الباقات والرصيد والصلاحيات لكل حساب')],
    payments: [t('Payments', 'الدفع'), t('Connect payment gateways and follow every payment', 'اربط بوابات الدفع وتابع كل عملية')],
    referrals: [t('Referrals', 'الإحالات'), t('Invite codes for members, and creator links that earn a share of sales', 'أكواد دعوة للأعضاء، وروابط لصناع المحتوى بنسبة من المبيعات')],
    content: [t('Content & look', 'المحتوى والشكل'), t('Edit any text on the site, the name and the colour', 'عدّل أي نص في الموقع، والاسم، واللون')],
    settings: [t('Site settings', 'إعدادات الموقع'), t('Prices, credits, announcements and maintenance', 'الأسعار والرصيد والإعلانات ووضع الصيانة')],
    server: [t('Server', 'السيرفر'), t('Storage, load, clean-up and updates', 'المساحة والضغط والتنظيف والتحديثات')]
  };

  const app = $('#app');
  let me = null, tab = 'overview';

  /* ── confirm sheet ── */
  function ask({ title, text, ok = t('Confirm', 'تأكيد'), danger = false, typed = '' }) {
    return new Promise((res) => {
      document.body.insertAdjacentHTML('beforeend', `<div class="sheet-bg on" data-ask><div class="sheet ask" role="dialog" aria-modal="true">
        <h3>${esc(title)}</h3><p>${esc(text)}</p>
        ${typed ? `<label class="fld"><span>${t(`Type ${typed} to confirm`, `اكتب ${typed} للتأكيد`)}</span><input data-typed autocomplete="off" dir="ltr"></label>` : ''}
        <div class="row-btns"><button class="btn btn-ghost" data-no>${t('Cancel', 'إلغاء')}</button><button class="btn ${danger ? 'btn-danger' : 'btn-accent'}" data-yes ${typed ? 'disabled' : ''}>${esc(ok)}</button></div></div></div>`);
      const bg = $('[data-ask]'), yes = $('[data-yes]', bg);
      const done = (v) => { bg.remove(); res(v); };
      if (typed) $('[data-typed]', bg).addEventListener('input', (e) => (yes.disabled = e.target.value.trim() !== typed));
      yes.onclick = () => done(true); $('[data-no]', bg).onclick = () => done(false);
      bg.addEventListener('click', (e) => { if (e.target === bg) done(false); });
      (typed ? $('[data-typed]', bg) : yes).focus();
    });
  }

  /* ── screens before the dashboard ── */
  function screen(inner) { app.innerHTML = `<main class="gate"><div class="gate-card">${LOGO}${inner}</div></main>`; }
  function notConnected() {
    screen(`<h1>${t('Server not connected', 'السيرفر مو مربوط')}</h1>
      <p>${t('Add your Supabase project URL and anon key to assets/config.js, then reload.', 'حط رابط مشروع Supabase والمفتاح العام (anon) في assets/config.js وحدّث الصفحة.')}</p>
      <a class="btn btn-ghost btn-block" href="index.html">${t('Back to the site', 'رجوع للموقع')}</a>`);
  }
  function login(err) {
    const G = '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2-1.9 3.3-4.7 3.3-8Z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8Z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4Z"/></svg>';
    screen(`<h1>Rise Admin</h1><p>${t('Sign in with the email listed as an admin.', 'سجّل دخولك بالإيميل المضاف كأدمن.')}</p>
      ${err ? `<p class="gate-err">${esc(err)}</p>` : ''}
      <button class="btn btn-ghost btn-block gate-g" data-google>${G}<span>${t('Continue with Google', 'الدخول بقوقل')}</span></button>
      <div class="gate-or"><span>${t('or', 'أو')}</span></div>
      <form class="gate-mail" data-mail><input type="email" required placeholder="you@email.com" autocomplete="email" dir="ltr" aria-label="Email">
        <button class="btn btn-accent" type="submit">${t('Email me a link', 'أرسل لي رابط')}</button></form>`);
    $('[data-google]').onclick = () => API.signInWith('google', location.origin + location.pathname);
    $('[data-mail]').onsubmit = async (e) => {
      e.preventDefault(); const b = $('button', e.target);
      await busy(b, () => API.signInEmail($('input', e.target).value.trim(), location.origin + location.pathname)).catch(() => null)
        && toast(t('Check your inbox for the sign-in link.', 'شيك إيميلك، أرسلنا لك رابط الدخول.'), 5000);
    };
  }
  async function noAccess() {
    screen(`<h1>${t('No admin access', 'ما عندك صلاحية أدمن')}</h1>
      <p>${t(`You're signed in as ${esc(me.email)}, which isn't an admin.`, `أنت داخل بـ ${esc(me.email)} وهذا الحساب مو أدمن.`)}</p>
      <button class="btn btn-ghost btn-block" data-out>${t('Sign out', 'تسجيل خروج')}</button>`);
    $('[data-out]').onclick = async () => { await API.signOut(); login(); };
  }

  /* ── shell ── */
  function shell() {
    const nav = TABS.map(([k, label, ic]) => `<a href="#${k}" data-tab="${k}">${ic}<span>${label}</span></a>`).join('');
    app.innerHTML = `<div class="shell">
      <aside class="side">
        <a class="side-brand" href="#overview">${LOGO}<span><b>Rise</b><small>Admin</small></span></a>
        <nav class="side-nav">${nav}</nav>
        <div class="side-foot">
          <div class="side-me"><span class="av">${esc((me.name || me.email || '?')[0].toUpperCase())}</span><span><b>${esc(me.name || '')}</b><small dir="ltr">${esc(me.email || '')}</small></span></div>
          <a href="index.html" class="side-link">${I.site}<span>${t('Open the site', 'افتح الموقع')}</span></a>
          <button class="side-link theme-btn" data-theme-toggle>${I.theme}<span>${t('Dark mode', 'الوضع الليلي')}</span></button>
          <button class="side-link" data-lang>${I.lang}<span>${LANG === 'ar' ? 'English' : 'العربية'}</span></button>
          <button class="side-link" data-out>${I.out}<span>${t('Sign out', 'تسجيل خروج')}</span></button>
        </div>
      </aside>
      <main class="main">
        <header class="top"><div><h1 data-title></h1><p data-sub></p></div>
          <div class="top-act"><a class="exit-btn m-only" href="index.html" aria-label="${t('Back to the site', 'رجوع للموقع')}">${I.out}<span>${t('Site', 'الموقع')}</span></a><button class="icon-btn m-only theme-btn" data-theme-toggle aria-label="${t('Dark mode', 'الوضع الليلي')}">${I.theme}</button><button class="icon-btn m-only" data-lang aria-label="Language">${I.lang}</button><button class="icon-btn" data-refresh aria-label="${t('Refresh', 'تحديث')}">${I.refresh}</button></div></header>
        <div id="view"></div>
      </main>
      <nav class="tabbar">${nav}</nav>
    </div>`;
    $$('[data-theme-toggle]').forEach((b) => (b.onclick = () => {
      const tt = 'dark'; // the Dune theme has one look
      document.documentElement.dataset.theme = tt;
      const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = tt === 'dark' ? '#100a0d' : '#100a0d';
      try { localStorage.setItem('rise.theme', tt); } catch {}
    }));
    $$('[data-lang]').forEach((b) => (b.onclick = () => { try { localStorage.setItem('raise.lang', LANG === 'ar' ? 'en' : 'ar'); } catch {} location.reload(); }));
    $('[data-out]').onclick = async () => { await API.signOut(); location.reload(); };
    $('[data-refresh]').onclick = (e) => { e.currentTarget.classList.add('spin-once'); setTimeout(() => e.currentTarget.classList.remove('spin-once'), 700); go(tab, true); };
    window.addEventListener('hashchange', () => go(location.hash.slice(1)));
  }

  const VIEWS = {};
  let seq = 0;
  async function go(k, quiet) {
    if (!VIEWS[k]) k = 'overview';
    tab = k;
    if (location.hash.slice(1) !== k) history.replaceState(null, '', '#' + k);
    $$('[data-tab]').forEach((a) => a.classList.toggle('on', a.dataset.tab === k));
    $('[data-title]').textContent = TITLES[k][0]; $('[data-sub]').textContent = TITLES[k][1];
    const view = $('#view'), my = ++seq;
    if (!quiet) view.innerHTML = '<div class="loading"><span class="spin"></span></div>';
    try {
      await VIEWS[k](view, () => my === seq);
      if (!quiet) { view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); }
    } catch (e) {
      if (my !== seq) return;
      view.innerHTML = `<div class="card empty-state"><b>${t('Could not load this page', 'ما قدرنا نحمّل الصفحة')}</b><p>${esc(e.message)}</p><button class="btn btn-ghost btn-sm" data-retry>${t('Try again', 'جرّب مرة ثانية')}</button></div>`;
      $('[data-retry]', view).onclick = () => go(k);
    }
  }

  /* ── health: what "busy" and "near full" mean on the free tier ── */
  function health(s) {
    const disk = s.db_bytes / s.db_limit, conn = s.connections / (s.max_connections || 60);
    if (disk > 0.9 || conn > 0.8) return { cls: 'bad', label: t('Under pressure', 'مضغوط'), note: disk > 0.9 ? t('Storage almost full — clean up old data.', 'المساحة قربت تخلص — نظّف البيانات القديمة.') : t('Many open connections right now.', 'فيه اتصالات كثيرة مفتوحة الحين.') };
    if (disk > 0.7 || conn > 0.5) return { cls: 'warn', label: t('Busy', 'عليه شغل'), note: t('Fine for now — keep an eye on it.', 'تمام حالياً — بس خلك متابع.') };
    return { cls: 'good', label: t('Healthy', 'شغال تمام'), note: t('Plenty of room and no load.', 'المساحة كافية وما عليه ضغط.') };
  }
  const pct = (a, b) => Math.min(100, Math.round((a / b) * 1000) / 10);

  /* ══ Overview ══ */
  VIEWS.overview = async (view, live) => {
    const [o, s, log] = await Promise.all([rpc('admin_overview'), rpc('admin_server'), rpc('admin_audit', { p_limit: 6 })]);
    if (!live()) return;
    const h = health(s), used = pct(s.db_bytes, s.db_limit);
    const plans = Object.assign({ free: 0, plus: 0, premium: 0 }, o.plans || {});
    const totalP = plans.free + plans.plus + plans.premium || 1;
    view.innerHTML = `
      <section class="kpis">
        ${kpi(t('Members', 'الأعضاء'), num(o.users), `+${num(o.users_7d)} ${t('this week', 'هالأسبوع')}`, I.users)}
        ${kpi(t('Videos this week', 'مقاطع هالأسبوع'), num(o.videos_7d), `${num(o.videos)} ${t('all time', 'من البداية')}`, I.bolt)}
        ${kpi(t('Revenue · 30 days', 'الدخل · 30 يوم'), money(o.revenue_30d), `${money(o.revenue)} ${t('all time', 'من البداية')}`, I.payments)}
        <a class="kpi card kpi-health" href="#server"><span class="kpi-ic">${I.server}</span><small>${t('Server', 'السيرفر')}</small>
          <b><i class="dot ${h.cls}"></i>${h.label}</b><span class="meter"><span style="width:${Math.max(used, 1.5)}%"></span></span><em>${used}% ${t('of 500 MB used', 'من 500 ميقا مستخدمة')}</em></a>
      </section>
      <section class="grid-2">
        <div class="card pad chart-card">
          <div class="card-head"><h2>${t('Last 14 days', 'آخر 14 يوم')}</h2>
            <div class="seg-s" data-metric><button class="on" data-m="videos">${t('Videos', 'المقاطع')}</button><button data-m="users">${t('New members', 'أعضاء جدد')}</button><button data-m="revenue">${t('Revenue', 'الدخل')}</button></div></div>
          <div class="chart" data-chart></div>
        </div>
        <div class="col">
          <div class="card pad">
            <div class="card-head"><h2>${t('Plans', 'الباقات')}</h2><span class="dim">${num(o.users)} ${t('members', 'عضو')}</span></div>
            <div class="stack" role="img" aria-label="${t('Members by plan', 'الأعضاء حسب الباقة')}">
              ${['free', 'plus', 'premium'].map((k) => plans[k] ? `<span class="p-${k}" style="flex:${plans[k]}" title="${k}: ${plans[k]}"></span>` : '').join('') || '<span class="p-empty" style="flex:1"></span>'}
            </div>
            <ul class="legend">
              ${[['free', 'Free'], ['plus', 'Plus'], ['premium', 'Premium']].map(([k, n]) => `<li><i class="p-${k}"></i><span>${n}</span><b>${num(plans[k])}</b><small>${Math.round((plans[k] / totalP) * 100)}%</small></li>`).join('')}
            </ul>
          </div>
          <div class="card pad">
            <div class="card-head"><h2>${t('Quick controls', 'تحكم سريع')}</h2></div>
            <div class="quick" data-quick><span class="spin sm"></span></div>
          </div>
        </div>
      </section>
      <section class="card pad">
        <div class="card-head"><h2>${t('Latest activity', 'آخر النشاط')}</h2><a class="link" href="#server">${t('Full log', 'السجل كامل')} ${I.chev}</a></div>
        ${logList(log)}
      </section>`;
    drawChart($('[data-chart]', view), o.daily || [], 'videos');
    $('[data-metric]', view).onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b));
      drawChart($('[data-chart]', view), o.daily || [], b.dataset.m);
    };
    quickControls($('[data-quick]', view));
  };

  function kpi(label, value, sub, ic) {
    return `<div class="kpi card"><span class="kpi-ic">${ic}</span><small>${label}</small><b>${value}</b><em>${sub}</em></div>`;
  }

  async function quickControls(box) {
    const s = await rpc('admin_settings');
    box.innerHTML = `
      <label class="sw-row"><span><b>${t('Maintenance mode', 'وضع الصيانة')}</b><small>${t('Pauses processing for everyone', 'يوقف المعالجة للكل مؤقتاً')}</small></span>${sw('maintenance', s.maintenance)}</label>
      <label class="sw-row"><span><b>${t('New sign-ups', 'التسجيل الجديد')}</b><small>${t('Shown as open on the site', 'مفتوح للزوار في الموقع')}</small></span>${sw('signups_open', s.signups_open)}</label>
      <label class="sw-row"><span><b>${t('Post to TikTok', 'النشر في تيك توك')}</b><small>${t('Off = only admins see it', 'مقفل = يظهر للأدمن بس')}</small></span>${sw('tiktok_post', s.tiktok_post)}</label>
      <form class="ann" data-ann><input value="${esc(s.announcement || '')}" placeholder="${t('Announcement shown at the top of the site…', 'إعلان يطلع أعلى الموقع…')}" aria-label="${t('Announcement', 'الإعلان')}"><button class="btn btn-sm btn-ink">${t('Publish', 'انشر')}</button></form>`;
    $$('input[type=checkbox]', box).forEach((c) => (c.onchange = async () => {
      try { await rpc('admin_settings_save', { p: { [c.dataset.k]: c.checked } }); toast(t('Saved', 'تم الحفظ')); }
      catch (e) { c.checked = !c.checked; toast(e.message); }
    }));
    $('[data-ann]', box).onsubmit = async (e) => {
      e.preventDefault();
      const v = $('input', e.target).value.trim();
      await busy($('button', e.target), () => rpc('admin_settings_save', { p: { announcement: v } }));
      toast(v ? t('Announcement published', 'انتشر الإعلان') : t('Announcement removed', 'انشال الإعلان'));
    };
  }
  const sw = (k, on) => `<span class="sw"><input type="checkbox" data-k="${k}" ${on ? 'checked' : ''}><i></i></span>`;

  /* one series, one colour: thin bars rounded at the top, a recessive grid, a tooltip per bar */
  function drawChart(box, rows, metric) {
    const W = 640, H = 220, padL = 34, padB = 26, padT = 12, n = rows.length || 1;
    const vals = rows.map((r) => +r[metric] || 0), max = Math.max(1, ...vals);
    const step = niceStep(max), top = Math.ceil(max / step) * step;
    const y = (v) => padT + (H - padT - padB) * (1 - v / top);
    const slot = (W - padL) / n, bw = Math.min(26, slot * 0.56);
    const fmt = (v) => (metric === 'revenue' ? money(v) : num(v));
    const fmtAxis = (v) => (metric === 'revenue' ? '$' + v : v);
    let grid = '';
    for (let v = 0; v <= top; v += step) grid += `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="g${v === 0 ? ' base' : ''}"/><text x="${padL - 8}" y="${y(v) + 4}" class="ax" text-anchor="end">${fmtAxis(v)}</text>`;
    const bars = rows.map((r, i) => {
      const v = vals[i], x = padL + slot * i + (slot - bw) / 2, yy = y(v), h = Math.max(0, y(0) - yy);
      const d = new Date(r.day + 'T00:00:00');
      const label = d.toLocaleDateString(LOC, { day: 'numeric', month: 'short' });
      const rr = Math.min(4, h, bw / 2);
      const path = h > 0 ? `M${x},${y(0)} V${yy + rr} Q${x},${yy} ${x + rr},${yy} H${x + bw - rr} Q${x + bw},${yy} ${x + bw},${yy + rr} V${y(0)} Z` : '';
      return `<g class="bar" data-tip="${esc(label)}|${esc(fmt(v))}" data-x="${x + bw / 2}" data-y="${yy}">
        <rect class="hit" x="${padL + slot * i}" y="${padT}" width="${slot}" height="${H - padT - padB}"/>${path ? `<path d="${path}"/>` : ''}
        ${i % 2 === (n - 1) % 2 ? `<text x="${x + bw / 2}" y="${H - 8}" class="ax" text-anchor="middle">${d.getDate()}</text>` : ''}</g>`;
    }).join('');
    // the chart reads left to right (dates) in both languages
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" dir="ltr" role="img" aria-label="${esc(t('Daily ', 'يومي ') + metric)}">${grid}${bars}</svg><div class="tip" hidden></div>
      <table class="sr-only"><tbody>${rows.map((r, i) => `<tr><td>${r.day}</td><td>${fmt(vals[i])}</td></tr>`).join('')}</tbody></table>`;
    const tip = $('.tip', box), sv = $('svg', box);
    $$('.bar', box).forEach((g) => {
      const show = () => {
        $$('.bar', box).forEach((b) => b.classList.toggle('on', b === g));
        const [d, v] = g.dataset.tip.split('|'); tip.innerHTML = `<small>${d}</small><b>${v}</b>`; tip.hidden = false;
        const r = sv.getBoundingClientRect(), k = r.width / W;
        tip.style.left = Math.min(Math.max(+g.dataset.x * k, 40), r.width - 40) + 'px'; tip.style.top = (+g.dataset.y * k - 8) + 'px';
      };
      g.addEventListener('pointerenter', show); g.addEventListener('click', show);
    });
    box.onpointerleave = () => { tip.hidden = true; $$('.bar', box).forEach((b) => b.classList.remove('on')); };
  }
  function niceStep(max) { const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))); const f = raw / p; return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p); }

  const ACTION = {
    'settings.save': t('changed site settings', 'عدّل إعدادات الموقع'), 'user.update': t('updated a member', 'عدّل حساب عضو'),
    'gateway.save': t('updated a payment gateway', 'عدّل بوابة دفع'), purge: t('cleaned up data', 'نظّف بيانات'),
    'payment.paid': t('paid', 'دفع'), 'texts.save': t('edited site texts', 'عدّل نصوص الموقع'), 'admin.add': t('added an admin', 'أضاف أدمن'), 'admin.remove': t('removed an admin', 'شال أدمن'),
    'user.create': t('created an account', 'أنشأ حساب'), 'user.delete': t('deleted an account', 'حذف حساب'), 'payment.refund': t('refunded a payment', 'استرجع مبلغ'),
    'server.analyze': t('optimised the database', 'حسّن قاعدة البيانات'), 'server.push_update': t('pushed an update', 'نشر تحديث')
  };
  function logList(rows) {
    if (!rows || !rows.length) return `<p class="empty">${t('Nothing yet.', 'ما فيه شي للحين.')}</p>`;
    return `<ul class="log">${rows.map((r) => {
      const d = r.detail || {};
      const extra = r.action === 'payment.paid' ? `${money(d.usd)} · ${esc(d.kind)} · ${esc(d.gateway)}` : r.action === 'purge' ? `${num(d.rows)} ${t('rows', 'سجل')}` : ['user.update', 'user.create', 'user.delete', 'admin.add', 'admin.remove'].includes(r.action) ? esc(d.email || '') : r.action === 'gateway.save' ? esc(d.gateway || '') : r.action === 'settings.save' ? esc(Object.keys(d).join(', ')) : '';
      return `<li><span class="log-dot ${r.action.split('.')[0]}"></span><span class="log-t"><b dir="auto">${esc(r.actor_email || t('system', 'النظام'))}</b> ${ACTION[r.action] || esc(r.action)}${extra ? `<small dir="auto">${extra}</small>` : ''}</span><time>${ago(r.at)}</time></li>`;
    }).join('')}</ul>`;
  }

  /* ══ Users ══ */
  VIEWS.users = async (view, live) => {
    let q = '', offset = 0, rows = [], total = 0;
    view.innerHTML = `<section class="card pad" data-admins><span class="spin sm"></span></section>
      <div class="toolbar"><label class="search">${I.search}<input type="search" placeholder="${t('Search by email or name', 'ابحث بالإيميل أو الاسم')}" data-q></label>
        <button class="btn btn-accent btn-sm add-btn" data-add>${I.plus}<span>${t('Add user', 'أضف مستخدم')}</span></button></div>
      <p class="dim small" data-count></p>
      <div class="card list" data-list></div><div class="more" data-more hidden><button class="btn btn-ghost btn-sm">${t('Load more', 'عرض المزيد')}</button></div>`;
    const list = $('[data-list]', view);
    async function load(reset) {
      if (reset) { offset = 0; rows = []; }
      const r = await rpc('admin_users', { p_q: q, p_limit: 40, p_offset: offset });
      if (!live()) return;
      rows = rows.concat(r.rows); total = r.total; offset = rows.length;
      $('[data-count]', view).textContent = `${num(total)} ${t('members', 'عضو')}`;
      $('[data-more]', view).hidden = rows.length >= total;
      list.innerHTML = rows.length ? rows.map(userRow).join('') : `<p class="empty">${t('No one matches that search.', 'ما فيه أحد بهالبحث.')}</p>`;
    }
    let timer;
    $('[data-q]', view).oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { q = e.target.value.trim(); load(true); }, 250); };
    $('[data-more] button', view).onclick = (e) => busy(e.target, () => load(false));
    list.onclick = (e) => { const r = e.target.closest('[data-uid]'); if (r) userSheet(rows.find((x) => x.id === r.dataset.uid), () => load(true)); };
    $('[data-add]', view).onclick = () => addUserSheet(() => load(true));
    adminsCard($('[data-admins]', view), () => load(true));
    await load(true);
  };
  const planPill = (p) => `<span class="planp p-${p}">${p === 'free' ? 'Free' : p === 'plus' ? 'Plus' : 'Premium'}</span>`;
  const credits = (u) => (u.plan === 'premium' || u.is_admin ? '∞' : num(u.weekly + u.bonus));
  function userRow(u) {
    return `<button class="urow" data-uid="${u.id}">
      <span class="av">${esc((u.name || u.email || '?')[0].toUpperCase())}</span>
      <span class="u-main"><b dir="auto">${esc(u.name || '—')}${u.is_admin ? ` <em class="tag">${t('admin', 'أدمن')}</em>` : ''}${u.banned ? ` <em class="tag bad">${t('suspended', 'موقوف')}</em>` : ''}</b><small dir="ltr">${esc(u.email || '')}</small></span>
      ${planPill(u.plan)}
      <span class="u-num"><b>${credits(u)}</b><small>${t('credits', 'رصيد')}</small></span>
      <span class="u-num hide-s"><b>${num(u.videos)}</b><small>${t('videos', 'مقطع')}</small></span>
      <span class="u-seen hide-s">${ago(u.last_seen)}</span>
      <span class="chev">${I.chev}</span></button>`;
  }
  /* admins: who can open this dashboard. An email that hasn't signed up yet becomes admin when it does. */
  async function adminsCard(box, after) {
    const paint = (d) => {
      box.innerHTML = `<div class="card-head"><h2>${I.shield.replace('<svg', '<svg class="h-ic"')} ${t('Admins', 'المشرفين (الأدمن)')}</h2><span class="dim small">${t('Admins process videos free and without limits', 'الأدمن يحسّن مقاطع مجاناً وبلا حدود')}</span></div>
        <div class="chips-list">${d.admins.map((a) => `<span class="achip"><span class="av sm">${esc((a.name || a.email || '?')[0].toUpperCase())}</span><span dir="ltr">${esc(a.email)}</span>${a.id === me.id ? `<em>${t('you', 'أنت')}</em>` : `<button data-rm="${esc(a.email)}" aria-label="${t('Remove', 'شيل')}">✕</button>`}</span>`).join('')}
          ${d.pending.map((e) => `<span class="achip wait" title="${t('Becomes admin on first sign-in', 'يصير أدمن أول ما يسجل دخول')}"><span class="av sm">…</span><span dir="ltr">${esc(e)}</span><em>${t('waiting', 'ينتظر')}</em><button data-rm="${esc(e)}" aria-label="${t('Remove', 'شيل')}">✕</button></span>`).join('')}</div>
        <form class="ann" data-addadm><input type="email" required dir="ltr" placeholder="${t('Add an admin by email…', 'أضف أدمن بالإيميل…')}" aria-label="Email"><button class="btn btn-sm btn-ink">${t('Add admin', 'أضف أدمن')}</button></form>`;
      $('[data-addadm]', box).onsubmit = async (e) => {
        e.preventDefault(); const inp = $('input', e.target), em = inp.value.trim();
        if (!(await ask({ title: t('Make this an admin?', 'تخليه أدمن؟'), text: t(`${em} will be able to change everything here, including payment keys.`, `${em} بيقدر يغيّر كل شي هنا، حتى مفاتيح الدفع.`), ok: t('Add admin', 'أضف أدمن') }))) return;
        paint(await busy($('button', e.target), () => rpc('admin_add_admin', { p_email: em }))); toast(t('Admin added', 'انضاف الأدمن')); after();
      };
      box.onclick = async (e) => {
        const b = e.target.closest('[data-rm]'); if (!b) return;
        if (!(await ask({ title: t('Remove admin?', 'تشيل الأدمن؟'), text: b.dataset.rm, ok: t('Remove', 'شيل'), danger: true }))) return;
        paint(await busy(b, () => rpc('admin_remove_admin', { p_email: b.dataset.rm }))); toast(t('Admin removed', 'انشال الأدمن')); after();
      };
    };
    try { paint(await rpc('admin_admins')); } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }

  function addUserSheet(after) {
    let plan = 'free';
    document.body.insertAdjacentHTML('beforeend', `<div class="sheet-bg" data-nu><form class="sheet" role="dialog" aria-modal="true">
      <button type="button" class="x" data-x aria-label="${t('Close', 'إغلاق')}">✕</button>
      <h3 class="sh-title">${t('Add a user', 'أضف مستخدم جديد')}</h3>
      <p class="dim small">${t('The account is ready at once. They sign in with Google or an email link using this address.', 'الحساب يجهز على طول، ويدخل صاحبه بقوقل أو برابط الإيميل بنفس هالإيميل.')}</p>
      <label class="fld"><span>${t('Email', 'الإيميل')}</span><input type="email" required dir="ltr" data-f="email" autocomplete="off"></label>
      <label class="fld"><span>${t('Name', 'الاسم')} <em>${t('optional', 'اختياري')}</em></span><input data-f="name" dir="auto"></label>
      <h4>${t('Plan', 'الباقة')}</h4>
      <div class="seg-s full" data-plan>${['free', 'plus', 'premium'].map((p) => `<button type="button" data-p="${p}" class="${p === plan ? 'on' : ''}">${p === 'free' ? 'Free' : p === 'plus' ? 'Plus' : 'Premium'}</button>`).join('')}</div>
      <label class="fld inline" data-days hidden><span>${t('For how many days', 'كم يوم')}</span><input type="number" min="1" max="3650" value="30" inputmode="numeric"></label>
      <label class="fld inline"><span>${t('Bonus credits', 'رصيد إضافي')}</span><input type="number" min="0" value="0" inputmode="numeric" data-f="credits"></label>
      <div class="row-btns"><button type="button" class="btn btn-ghost" data-x>${t('Cancel', 'إلغاء')}</button><button class="btn btn-accent" data-save>${t('Create account', 'أنشئ الحساب')}</button></div>
    </form></div>`);
    const bg = $('[data-nu]'), f = $('form', bg); requestAnimationFrame(() => bg.classList.add('on'));
    const close = () => { bg.classList.remove('on'); setTimeout(() => bg.remove(), 350); };
    $$('[data-x]', bg).forEach((b) => (b.onclick = close)); bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    $('[data-plan]', bg).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; plan = b.dataset.p; $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b)); $('[data-days]', bg).hidden = plan === 'free'; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = { action: 'create', email: $('[data-f=email]', f).value.trim(), name: $('[data-f=name]', f).value.trim(), plan, plan_days: +$('[data-days] input', f).value || 30, credits: +$('[data-f=credits]', f).value || 0 };
      const r = await busy($('[data-save]', f), () => API.fn('admin-users', body));
      if (!r || !r.ok) return toast((r && r.error) || 'error', 4500);
      toast(t('Account created', 'انشأ الحساب')); close(); after();
    };
    setTimeout(() => $('[data-f=email]', f).focus(), 200);
  }

  function userSheet(u, after) {
    const isMe = u.id === me.id;
    let plan = u.plan, add = 0;
    document.body.insertAdjacentHTML('beforeend', `<div class="sheet-bg" data-us><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(u.email)}">
      <button class="x" data-x aria-label="${t('Close', 'إغلاق')}">✕</button>
      <div class="sh-head"><span class="av lg">${esc((u.name || u.email || '?')[0].toUpperCase())}</span><div><h3 dir="auto">${esc(u.name || '—')}</h3><p dir="ltr">${esc(u.email || '')}</p></div></div>
      <div class="facts4">
        <div><small>${t('Credits', 'الرصيد')}</small><b>${credits(u)}</b></div><div><small>${t('Videos', 'المقاطع')}</small><b>${num(u.videos)}</b></div>
        <div><small>${t('Joined', 'انضم')}</small><b>${date(u.created_at)}</b></div><div><small>${t('Last seen', 'آخر ظهور')}</small><b>${ago(u.last_seen)}</b></div>
      </div>
      <h4>${t('Plan', 'الباقة')}${u.plan !== 'free' && u.plan_until ? `<small>${t('until', 'لين')} ${date(u.plan_until)}</small>` : ''}</h4>
      <div class="seg-s full" data-plan>${['free', 'plus', 'premium'].map((p) => `<button data-p="${p}" class="${p === plan ? 'on' : ''}">${p === 'free' ? 'Free' : p === 'plus' ? 'Plus' : 'Premium'}</button>`).join('')}</div>
      <label class="fld inline" data-days hidden><span>${t('For how many days', 'كم يوم')}</span><input type="number" min="1" max="3650" value="30" inputmode="numeric"></label>
      <h4>${t('Add credits', 'أضف رصيد')}<small>${t('bonus, never expires', 'إضافي وما ينتهي')}</small></h4>
      <div class="chips" data-add>${[10, 50, 100, 500].map((v) => `<button data-v="${v}">+${v}</button>`).join('')}<input type="number" inputmode="numeric" placeholder="${t('Other', 'رقم ثاني')}" aria-label="${t('Custom amount', 'مبلغ مخصص')}"></div>
      <div class="sw-list">
        <label class="sw-row"><span><b>${t('Suspend account', 'إيقاف الحساب')}</b><small>${t('Blocks processing and payments', 'يمنع المعالجة والدفع')}</small></span>${sw('banned', u.banned)}</label>
        <label class="sw-row"><span><b>${t('Admin access', 'صلاحية أدمن')}</b><small>${isMe ? t('You cannot remove your own access', 'ما تقدر تشيل صلاحيتك بنفسك') : t('Can open this dashboard', 'يقدر يفتح هاللوحة')}</small></span>${sw('is_admin', u.is_admin).replace('<input', isMe ? '<input disabled' : '<input')}</label>
      </div>
      <div class="row-btns"><button class="btn btn-ghost" data-x>${t('Cancel', 'إلغاء')}</button><button class="btn btn-accent" data-save>${t('Save changes', 'احفظ التعديلات')}</button></div>
      ${isMe ? '' : `<button class="link-danger" data-del>${I.trash}<span>${t('Delete this account', 'احذف هالحساب')}</span></button>`}
    </div></div>`);
    const bg = $('[data-us]'); requestAnimationFrame(() => bg.classList.add('on'));
    const close = () => { bg.classList.remove('on'); setTimeout(() => bg.remove(), 350); };
    $$('[data-x]', bg).forEach((b) => (b.onclick = close)); bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    $('[data-plan]', bg).onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return; plan = b.dataset.p;
      $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b));
      $('[data-days]', bg).hidden = plan === 'free' || plan === u.plan;
    };
    const addBox = $('[data-add]', bg), addIn = $('input', addBox);
    addBox.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; add = +b.dataset.v; addIn.value = ''; $$('button', addBox).forEach((x) => x.classList.toggle('on', x === b)); };
    addIn.oninput = () => { add = Math.round(+addIn.value || 0); $$('button', addBox).forEach((x) => x.classList.remove('on')); };
    const del = $('[data-del]', bg);
    if (del) del.onclick = async () => {
      if (!(await ask({ title: t('Delete this account?', 'تحذف هالحساب؟'), text: t(`${u.email} and all its history will be deleted. This cannot be undone.`, `${u.email} وكل سجله بينحذف. ما تقدر ترجعه.`), ok: t('Delete', 'احذف'), danger: true, typed: 'DELETE' }))) return;
      const r = await busy(del, () => API.fn('admin-users', { action: 'delete', id: u.id, email: u.email }));
      if (!r || !r.ok) return toast((r && r.error) || 'error', 4500);
      toast(t('Account deleted', 'انحذف الحساب')); close(); after();
    };
    $('[data-save]', bg).onclick = async (e) => {
      const p = {};
      if (plan !== u.plan) { p.plan = plan; if (plan !== 'free') p.plan_days = +$('[data-days] input', bg).value || 30; }
      if (add) p.bonus_add = add;
      const ban = $('[data-k=banned]', bg).checked, adm = $('[data-k=is_admin]', bg).checked;
      if (ban !== u.banned) p.banned = ban;
      if (adm !== u.is_admin) p.is_admin = adm;
      if (!Object.keys(p).length) return close();
      if (p.is_admin === true && !(await ask({ title: t('Give admin access?', 'تعطيه صلاحية أدمن؟'), text: t(`${u.email} will be able to change everything here, including payment keys.`, `${u.email} بيقدر يغيّر كل شي هنا، حتى مفاتيح الدفع.`), ok: t('Make admin', 'خله أدمن') }))) return;
      await busy(e.currentTarget, () => rpc('admin_update_user', { p_id: u.id, p }));
      toast(t('Saved', 'تم الحفظ')); close(); after();
    };
  }

  /* ══ Payments: gateways + every payment ══ */
  const GW = {
    dodo: { color: '#4a6b00', mark: 'D', site: 'https://app.dodopayments.com', pays: t('Cards · Apple Pay · Google Pay — taxes handled, payouts to a Saudi bank', 'البطاقات · Apple Pay · Google Pay — يتكفّل بالضرائب، والسحب لبنك سعودي'),
      pub: ['Product ID', 'pdt_…'], sec: ['API key', t('from Developer → API Keys', 'من Developer ← API Keys')],
      hint: t('Products → your pay-what-you-want product gives the Product ID; Developer → API Keys gives the key; add the webhook URL above under Developer → Webhooks (payment.succeeded). Test keys work with Test, live keys with Live.', 'رقم المنتج من Products (المنتج اللي فيه Pay What You Want)، والمفتاح من Developer ← API Keys، وأضف رابط الإشعارات اللي فوق في Developer ← Webhooks مع حدث payment.succeeded. مفتاح التجربة مع "تجريبي"، والحقيقي مع "حقيقي".') },
    moyasar: { color: '#0f6e5b', mark: 'M', site: 'https://dashboard.moyasar.com', pays: t('mada · Apple Pay · STC Pay · Visa / Mastercard', 'مدى · Apple Pay · STC Pay · فيزا / ماستركارد'),
      pub: ['Publishable key', 'pk_test_… / pk_live_…'], sec: ['Secret key', 'sk_test_… / sk_live_…'], local: true,
      hint: t('Dashboard → Settings → API Keys. Prices are charged in SAR.', 'من لوحة ميسر ← الإعدادات ← مفاتيح API. يتم الخصم بالريال.') },
    tap: { color: '#1f2a44', mark: 'T', site: 'https://businesses.tap.company', pays: t('mada · Apple Pay · KNET · Benefit · cards', 'مدى · Apple Pay · كي نت · بنفت · البطاقات'),
      pub: ['Public key', 'pk_test_… / pk_live_…'], sec: ['Secret key', 'sk_test_… / sk_live_…'], local: true,
      hint: t('Tap dashboard → goSell → API credentials.', 'من لوحة تاب ← goSell ← بيانات API.') },
    stripe: { color: '#635bff', mark: 'S', site: 'https://dashboard.stripe.com/apikeys', pays: t('Cards · Apple Pay · Google Pay', 'البطاقات · Apple Pay · Google Pay'),
      pub: ['Publishable key', 'pk_test_… (optional)'], sec: ['Secret key', 'sk_test_… / sk_live_… / rk_…'],
      hint: t('Developers → API keys. A restricted key needs Checkout Sessions: write.', 'Developers ← API keys. لو مفتاح مقيّد لازم فيه صلاحية Checkout Sessions.') },
    paypal: { color: '#003087', mark: 'P', site: 'https://developer.paypal.com/dashboard/applications', pays: t('PayPal balance · cards · Pay Later', 'رصيد باي بال · البطاقات · ادفع لاحقاً'),
      pub: ['Client ID', 'A…'], sec: ['Client secret', 'E…'],
      hint: t('Developer dashboard → Apps & Credentials. Test mode uses the Sandbox app.', 'لوحة المطورين ← Apps & Credentials. وضع التجربة يستخدم تطبيق Sandbox.') }
  };
  VIEWS.payments = async (view, live) => {
    const [gws, pays] = await Promise.all([rpc('admin_gateways'), rpc('admin_payments', { p_status: '', p_limit: 50, p_offset: 0 })]);
    if (!live()) return;
    const on = gws.filter((g) => g.enabled).length;
    view.innerHTML = `
      <div class="sec-head"><h2>${t('Payment gateways', 'بوابات الدفع')}</h2><span class="pill ${on ? 'good' : 'warn'}">${on ? t(`${on} active`, `${on} شغالة`) : t('None active yet', 'ولا وحدة شغالة')}</span></div>
      <p class="sec-note">${t('Paste the keys from each provider and press Save — checkout picks them up immediately. Secret keys are stored on the server and never shown again.', 'الصق المفاتيح من كل مزود واضغط حفظ — الدفع يشتغل عليها على طول. المفاتيح السرية تنحفظ في السيرفر وما تنعرض مرة ثانية.')}</p>
      <div class="gws">${gws.map(gwCard).join('')}</div>
      <div class="sec-head"><h2>${t('Payments', 'العمليات')}</h2>
        <div class="seg-s" data-pf>${[['', t('All', 'الكل')], ['paid', t('Paid', 'مدفوع')], ['pending', t('Pending', 'معلّق')], ['failed', t('Failed', 'فشل')], ['refunded', t('Refunded', 'مسترجع')]].map(([k, l]) => `<button data-s="${k}" class="${k ? '' : 'on'}">${l}</button>`).join('')}</div></div>
      <div class="card list" data-pays>${payRows(pays)}</div>`;
    $$('.gw', view).forEach(wireGw);
    $('[data-pf]', view).onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b));
      $('[data-pays]', view).innerHTML = payRows(await rpc('admin_payments', { p_status: b.dataset.s, p_limit: 50, p_offset: 0 }));
    };
    $('[data-pays]', view).onclick = async (e) => {
      const b = e.target.closest('[data-refund]'); if (!b) return;
      if (!(await ask({ title: t('Mark as refunded?', 'تسجلها كمسترجعة؟'), text: t('This takes back the credits or plan days it gave. Send the money back from the provider\'s own dashboard.', 'هذا يسحب الرصيد أو أيام الباقة اللي أخذها. رجّع الفلوس نفسها من لوحة مزود الدفع.'), ok: t('Mark refunded', 'سجّل الاسترجاع'), danger: true }))) return;
      await busy(b, () => rpc('admin_refund_payment', { p_id: b.dataset.refund }));
      toast(t('Marked as refunded', 'انسجلت كمسترجعة')); go('payments', true);
    };
  };
  function gwCard(g) {
    const M = GW[g.id] || { color: '#444', mark: '?', pays: '', pub: ['Public key', ''], sec: ['Secret key', ''] };
    const hook = `${API.url}/functions/v1/pay?gw=${g.id}`;
    const status = !g.enabled ? ['off', t('Off', 'مقفلة')] : g.mode === 'live' ? ['good', t('Live', 'حقيقي')] : ['warn', t('Test mode', 'تجريبي')];
    return `<article class="card gw" data-gw="${g.id}">
      <header class="gw-head">
        <span class="gw-mark" style="background:${M.color}">${M.mark}</span>
        <span class="gw-name"><b>${esc(g.name)}</b><small>${M.pays}</small></span>
        <span class="pill ${status[0]}">${status[1]}</span>
        <span class="sw" title="${t('Show at checkout', 'يظهر عند الدفع')}"><input type="checkbox" data-enable ${g.enabled ? 'checked' : ''} aria-label="${t('Enabled', 'مفعّلة')}"><i></i></span>
      </header>
      <button class="gw-toggle" data-open aria-expanded="false">${g.secret_set ? t('Keys saved', 'المفاتيح محفوظة') + ` · <code dir="ltr">${esc(g.secret_hint)}</code>` : t('Add keys', 'أضف المفاتيح')} ${I.chev}</button>
      <div class="gw-body" hidden>
        <div class="seg-s full" data-mode><button data-m="test" class="${g.mode === 'test' ? 'on' : ''}">${t('Test', 'تجريبي')}</button><button data-m="live" class="${g.mode === 'live' ? 'on' : ''}">${t('Live', 'حقيقي')}</button></div>
        <label class="fld"><span>${M.pub[0]}</span><input data-f="public_key" value="${esc(g.public_key || '')}" placeholder="${esc(M.pub[1])}" dir="ltr" autocomplete="off" spellcheck="false"></label>
        <label class="fld"><span>${M.sec[0]} ${g.secret_set ? `<em>${t('saved', 'محفوظ')} ${esc(g.secret_hint)}</em>` : ''}</span><input data-f="secret_key" type="password" placeholder="${g.secret_set ? t('Leave empty to keep the saved key', 'خله فاضي عشان يبقى المفتاح المحفوظ') : esc(M.sec[1])}" dir="ltr" autocomplete="new-password" spellcheck="false"></label>
        ${M.local ? `<label class="fld"><span>${t('SAR per US dollar', 'كم ريال للدولار')}</span><input data-x="usd_rate" type="number" step="0.01" min="0.1" value="${esc(g.extra.usd_rate ?? 3.75)}" dir="ltr" inputmode="decimal"></label>` : ''}
        <div class="fld"><span>${t('Webhook / notification URL', 'رابط الإشعارات (Webhook)')} <em>${t('optional, recommended', 'اختياري ومستحسن')}</em></span><div class="copy"><code dir="ltr">${esc(hook)}</code><button type="button" class="icon-btn sm" data-copy="${esc(hook)}" aria-label="${t('Copy', 'نسخ')}">${I.copy}</button></div></div>
        <p class="gw-hint">${M.hint} <a href="${M.site}" target="_blank" rel="noopener">${t('Open dashboard', 'افتح لوحتهم')} ↗</a></p>
        <div class="row-btns"><button class="btn btn-ghost" data-test>${t('Test connection', 'اختبر الاتصال')}</button><button class="btn btn-accent" data-save>${t('Save', 'حفظ')}</button></div>
        <p class="gw-result" data-result hidden></p>
      </div>
    </article>`;
  }
  function wireGw(card) {
    const id = card.dataset.gw, body = $('.gw-body', card), open = $('[data-open]', card);
    let mode = $('[data-mode] .on', card).dataset.m;
    open.onclick = () => { body.hidden = !body.hidden; open.setAttribute('aria-expanded', !body.hidden); card.classList.toggle('open', !body.hidden); };
    $('[data-mode]', card).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b)); };
    $('[data-copy]', card).onclick = (e) => { navigator.clipboard?.writeText(e.currentTarget.dataset.copy).then(() => toast(t('Copied', 'تم النسخ'))); };
    const result = (ok, msg) => { const r = $('[data-result]', card); r.hidden = false; r.className = 'gw-result ' + (ok ? 'ok' : 'bad'); r.innerHTML = (ok ? I.check : '') + esc(msg); };
    const save = async (patch) => { await rpc('admin_gateway_save', { p_id: id, p: patch }); };
    $('[data-save]', card).onclick = async (e) => {
      const p = { mode, public_key: $('[data-f=public_key]', card).value.trim() };
      const sec = $('[data-f=secret_key]', card).value.trim(); if (sec) p.secret_key = sec;
      const rate = $('[data-x=usd_rate]', card); if (rate) p.extra = { usd_rate: +rate.value || 3.75 };
      if (sec && mode === 'live' && /_test_/.test(sec)) result(false, t('That looks like a test key, but Live is selected.', 'شكله مفتاح تجريبي وأنت مختار حقيقي.'));
      await busy(e.currentTarget, () => save(p));
      toast(t('Gateway saved', 'انحفظت البوابة')); go('payments', true);
    };
    $('[data-test]', card).onclick = async (e) => {
      const r = await busy(e.currentTarget, () => API.fn('pay-test', { gateway: id }));
      result(r.ok, r.ok ? t('Connected — the keys work.', 'متصل — المفاتيح شغالة.') : r.error);
    };
    $('[data-enable]', card).onchange = async (e) => {
      const c = e.target;
      if (c.checked && !$('[data-open]', card).textContent.includes('••••')) { c.checked = false; toast(t('Add the secret key first.', 'أضف المفتاح السري أول.')); body.hidden = false; card.classList.add('open'); return; }
      try { await save({ enabled: c.checked }); toast(c.checked ? t('Shown at checkout', 'صارت تظهر عند الدفع') : t('Hidden from checkout', 'انشالت من صفحة الدفع')); go('payments', true); }
      catch (err) { c.checked = !c.checked; toast(err.message); }
    };
  }
  const STATUS = { paid: ['good', t('Paid', 'مدفوع')], pending: ['warn', t('Pending', 'معلّق')], failed: ['bad', t('Failed', 'فشل')], refunded: ['off', t('Refunded', 'مسترجع')] };
  function payRows(rows) {
    if (!rows || !rows.length) return `<p class="empty">${t('No payments yet. They appear here as soon as someone checks out.', 'ما فيه عمليات للحين. بتطلع هنا أول ما أحد يدفع.')}</p>`;
    return rows.map((p) => `<div class="prow">
      <span class="gw-mark sm" style="background:${(GW[p.gateway] || {}).color || '#444'}">${(GW[p.gateway] || {}).mark || '?'}</span>
      <span class="u-main"><b>${p.kind === 'credits' ? `${num(p.credits)} ${t('credits', 'رصيد')}` : `${p.kind === 'plus' ? 'Plus' : 'Premium'} · ${p.days} ${t('days', 'يوم')}`}</b><small dir="ltr">${esc(p.email || '—')}</small></span>
      <span class="u-num"><b>${money(p.amount)}</b><small>${p.charge_currency && p.charge_currency !== 'USD' ? `${(+p.charge_amount).toFixed(2)} ${esc(p.charge_currency)}` : esc(p.gateway)}</small></span>
      <span class="pill ${STATUS[p.status][0]}">${STATUS[p.status][1]}</span>
      <span class="u-seen hide-s">${ago(p.created_at)}</span>
      ${p.status === 'paid' ? `<button class="btn btn-ghost btn-sm" data-refund="${p.id}">${t('Refund', 'استرجاع')}</button>` : '<span class="ph"></span>'}
    </div>`).join('');
  }

  /* ══ Content: name, colour, and every text on the site ══ */
  const SWATCHES = ['#ff6a2b', '#e5484d', '#d6409f', '#8e4ec6', '#3e63dd', '#0090ff', '#12a594', '#30a46c', '#f5a524', '#1c1510'];
  const PAGES_EDIT = [['index.html', t('Home page', 'الصفحة الرئيسية')], ['optimizer.html', t('Optimizer', 'المحسّن')], ['shop.html', t('Pricing', 'الأسعار')], ['analytics.html', t('Analyzer', 'المحلل')],
    ['guide.html', t('Upload guide', 'دليل الرفع')], ['terms.html', t('Terms', 'الشروط')], ['privacy.html', t('Privacy', 'الخصوصية')], ['refund.html', t('Refunds', 'الاسترجاع')]];
  /* ══ Referrals: member invite codes + creator links ══ */
  VIEWS.referrals = async (view, live) => {
    const r = await rpc('admin_affiliates');
    if (!live()) return;
    const links = r.links || [];
    const tot = links.reduce((a, s) => ({ clicks: a.clicks + s.clicks, signups: a.signups + s.signups, sales: a.sales + +s.sales, due: a.due + +s.due }), { clicks: 0, signups: 0, sales: 0, due: 0 });
    const row = (s) => `<div class="ref-row" data-id="${s.id}">
        <div class="ref-who"><b>${esc(s.name)}</b><small dir="ltr">?ref=${esc(s.code)}</small>${s.active ? '' : `<span class="pill-s off">${t('Paused', 'موقوف')}</span>`}</div>
        <div><small>${t('Visits', 'الزيارات')}</small><b>${num(s.clicks)}</b></div>
        <div><small>${t('Sign-ups', 'التسجيلات')}</small><b>${num(s.signups)}</b></div>
        <div><small>${t('Sales', 'المبيعات')}</small><b>${money(s.sales)}</b></div>
        <div><small>${t('Share', 'النسبة')}</small><b>${ltr(num(s.percent) + '%')}</b></div>
        <div><small>${t('Due', 'المستحق')}</small><b class="${+s.due > 0 ? 'acc-t' : ''}">${money(s.due)}</b></div>
        <div class="ref-act"><button class="icon-btn" data-copy="${esc(location.origin + '/?ref=' + s.code)}" aria-label="${t('Copy link', 'نسخ الرابط')}">${svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>')}</button><button class="icon-btn" data-edit aria-label="${t('Edit', 'تعديل')}">${I.pen}</button></div>
      </div>`;
    view.innerHTML = `
      <section class="kpis">
        ${kpi(t('Creator links', 'روابط صناع المحتوى'), num(links.length), `${num(links.filter((s) => s.active).length)} ${t('active', 'شغّال')}`, I.users)}
        ${kpi(t('Visits from links', 'زيارات الروابط'), num(tot.clicks), `${num(tot.signups)} ${t('signed up', 'سجّلوا')}`, I.bolt)}
        ${kpi(t('Sales from links', 'مبيعات الروابط'), money(tot.sales), `${money(tot.due)} ${t('due to creators', 'مستحق للصناع')}`, I.payments)}
        ${kpi(t('Member invites', 'دعوات الأعضاء'), num(r.invited_total), `${num(r.reward)} ${t('credits each', 'كريدت لكل دعوة')}`, I.shield)}
      </section>
      <section class="card pad">
        <div class="card-head"><h2>${t('Creator links', 'روابط صناع المحتوى')}</h2><button class="btn btn-accent btn-sm" data-new>${I.plus}<span>${t('New link', 'رابط جديد')}</span></button></div>
        <p class="dim small">${t('Each creator gets a link and a share of what the people they bring in pay. They see their own report at partner.html after signing in with the email you set here.', 'كل صانع محتوى له رابط ونسبة من اللي يدفعه الناس اللي يجيبهم. يشوف تقريره في صفحة partner.html بعد ما يسجّل دخول بالإيميل اللي تحطه هنا.')}</p>
        <div class="ref-list">${links.length ? links.map(row).join('') : `<div class="empty-state"><b>${t('No creator links yet', 'ما فيه روابط للحين')}</b><p>${t('Create one for a creator you work with.', 'سوّ رابط لأول صانع محتوى تشتغل معه.')}</p></div>`}</div>
      </section>
      <section class="grid-2">
        <div class="card pad">
          <div class="card-head"><h2>${t('Member invite codes', 'أكواد دعوة الأعضاء')}</h2></div>
          <p class="dim small">${t('Every account has its own code in its account window. When a new account signs up with it, both get credits.', 'كل حساب له كوده في نافذة الحساب. لما يسجّل حساب جديد بكوده، الاثنين ياخذون كريدت.')}</p>
          <form class="ref-set" data-refset>
            <label class="fld inline"><span>${t('Credits for the inviter', 'كريدت للي دعا')}</span><input type="number" min="0" max="1000" value="${r.reward}" data-k="referral_reward" inputmode="numeric"></label>
            <label class="fld inline"><span>${t('Credits for the new account', 'كريدت للحساب الجديد')}</span><input type="number" min="0" max="1000" value="${r.bonus}" data-k="referral_bonus" inputmode="numeric"></label>
            <button class="btn btn-ghost btn-sm">${t('Save', 'حفظ')}</button>
          </form>
        </div>
        <div class="card pad">
          <div class="card-head"><h2>${t('Top inviters', 'أكثر من دعا')}</h2><span class="dim">${num(r.invited_total)} ${t('joined by invite', 'انضموا بدعوة')}</span></div>
          ${(r.inviters || []).length ? `<ul class="ref-top">${r.inviters.map((x, i) => `<li><i>${i + 1}</i><span><b>${esc(x.name || x.email)}</b><small dir="ltr">${esc(x.email)} · ${esc(x.code || '')}</small></span><b>${num(x.invited)}</b></li>`).join('')}</ul>` : `<p class="dim small">${t('No invites yet.', 'ما فيه دعوات للحين.')}</p>`}
        </div>
      </section>`;
    $('[data-new]', view).onclick = () => refSheet(null, () => go('referrals', true));
    $$('.ref-row', view).forEach((el) => {
      const s = links.find((x) => x.id === el.dataset.id);
      $('[data-edit]', el).onclick = () => refSheet(s, () => go('referrals', true));
      $('[data-copy]', el).onclick = async (e) => { try { await navigator.clipboard.writeText(e.currentTarget.dataset.copy); toast(t('Link copied', 'انسخ الرابط')); } catch { prompt('', e.currentTarget.dataset.copy); } };
    });
    $('[data-refset]', view).onsubmit = async (e) => {
      e.preventDefault();
      const p = {}; $$('input', e.target).forEach((i) => (p[i.dataset.k] = Math.max(0, +i.value || 0)));
      await busy($('button', e.target), () => rpc('admin_settings_save', { p })); toast(t('Saved', 'تم الحفظ'));
    };
  };
  function refSheet(s, after) {
    document.body.insertAdjacentHTML('beforeend', `<div class="sheet-bg" data-rs><form class="sheet" role="dialog" aria-modal="true">
      <button type="button" class="x" data-x aria-label="${t('Close', 'إغلاق')}">✕</button>
      <h3 class="sh-title">${s ? t('Edit creator link', 'تعديل رابط') : t('New creator link', 'رابط جديد لصانع محتوى')}</h3>
      <label class="fld"><span>${t('Creator name', 'اسم صانع المحتوى')}</span><input required data-f="name" value="${esc(s ? s.name : '')}" dir="auto"></label>
      <label class="fld"><span>${t('Link code', 'كود الرابط')} <em>${t('letters, numbers, - or _', 'حروف إنجليزية وأرقام و - أو _')}</em></span><input required data-f="code" value="${esc(s ? s.code : '')}" dir="ltr" pattern="[a-zA-Z0-9_-]{3,24}" autocomplete="off"></label>
      <p class="dim small" data-preview dir="ltr"></p>
      <label class="fld"><span>${t('Creator email (for their report)', 'إيميل صانع المحتوى (عشان يشوف تقريره)')} <em>${t('optional', 'اختياري')}</em></span><input type="email" data-f="owner_email" value="${esc(s ? s.owner_email || '' : '')}" dir="ltr"></label>
      <label class="fld inline"><span>${t('Share of sales (%)', 'نسبته من المبيعات (%)')}</span><input type="number" min="0" max="90" step="0.5" required data-f="percent" value="${s ? s.percent : 20}" inputmode="decimal"></label>
      ${s ? `<label class="fld inline"><span>${t('Already paid to them ($)', 'المدفوع له ($)')}</span><input type="number" min="0" step="0.01" data-f="paid_out" value="${s.paid_out}" inputmode="decimal"></label>
      <label class="ref-tgl"><span class="sw"><input type="checkbox" data-f="active" ${s.active ? 'checked' : ''}><i></i></span>${t('Link is active', 'الرابط شغّال')}</label>` : ''}
      <div class="row-btns">${s ? `<button type="button" class="btn btn-danger" data-del>${t('Delete', 'حذف')}</button>` : ''}<button type="button" class="btn btn-ghost" data-x>${t('Cancel', 'إلغاء')}</button><button class="btn btn-accent" data-save>${t('Save', 'حفظ')}</button></div>
    </form></div>`);
    const bg = $('[data-rs]'), f = $('form', bg); requestAnimationFrame(() => bg.classList.add('on'));
    const close = () => { bg.classList.remove('on'); setTimeout(() => bg.remove(), 350); };
    const prev = () => ($('[data-preview]', f).textContent = location.origin + '/?ref=' + ($('[data-f=code]', f).value.trim().toLowerCase() || '…'));
    $('[data-f=code]', f).addEventListener('input', prev); prev();
    $$('[data-x]', bg).forEach((b) => (b.onclick = close)); bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    if (s) $('[data-del]', f).onclick = async () => {
      if (!(await ask({ title: t('Delete this link?', 'تحذف الرابط؟'), text: t('Its numbers are removed. People who signed up through it stay members.', 'أرقامه تنحذف، والناس اللي سجّلوا منه يبقون أعضاء.'), ok: t('Delete', 'حذف'), danger: true }))) return;
      await busy($('[data-del]', f), () => rpc('admin_affiliate_delete', { p_id: s.id })); toast(t('Deleted', 'انحذف')); close(); after();
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = (k) => { const i = $(`[data-f=${k}]`, f); return i ? (i.type === 'checkbox' ? i.checked : i.value.trim()) : undefined; };
      const p = { name: v('name'), code: v('code').toLowerCase(), owner_email: v('owner_email'), percent: +v('percent') };
      if (s) { p.paid_out = +v('paid_out') || 0; p.active = v('active'); }
      await busy($('[data-save]', f), () => rpc('admin_affiliate_save', { p_id: s ? s.id : null, p }));
      toast(t('Saved', 'تم الحفظ')); close(); after();
    };
    setTimeout(() => $('[data-f=name]', f).focus(), 200);
  }

  VIEWS.content = async (view, live) => {
    const s = await rpc('admin_settings');
    if (!live()) return;
    const texts = s.texts || { ar: {}, en: {} };
    let color = s.accent_color || '#ff6a2b';
    const rows = (lang) => Object.entries(texts[lang] || {});
    const list = (lang) => rows(lang).length ? rows(lang).map(([k, v]) => `<li><div class="tx"><s dir="auto">${esc(k)}</s><b dir="auto">${esc(v)}</b></div><button class="btn btn-ghost btn-sm" data-undo-lang="${lang}" data-undo-key="${esc(k)}">${t('Undo', 'رجّع')}</button></li>`).join('')
      : `<li class="empty">${t('No changes yet.', 'ما فيه تعديلات للحين.')}</li>`;
    view.innerHTML = `
      <section class="grid-2">
        <div class="card pad">
          <div class="card-head"><h2>${t('Edit texts on the site', 'عدّل النصوص في الموقع')}</h2></div>
          <p class="sec-note">${t('Open a page, click any text — a title, a button, a price line — type the new text and press Enter, then "Save & publish". Changes apply to the language you are viewing.', 'افتح أي صفحة، اضغط على أي نص — عنوان، زر، سطر سعر — اكتب النص الجديد واضغط Enter، بعدها "احفظ وانشر". التعديل يطبق على اللغة اللي تشوفها.')}</p>
          <div class="page-grid">${PAGES_EDIT.map(([h, n]) => `<a class="page-tile" href="${h}?edit" target="_blank" rel="noopener">${I.pen}<span>${n}</span></a>`).join('')}</div>
        </div>
        <div class="card pad">
          <div class="card-head"><h2>${t('Name & colour', 'الاسم واللون')}</h2></div>
          <label class="fld"><span>${t('Site name', 'اسم الموقع')}</span><input data-k="brand_name" value="${esc(s.brand_name || 'Rise')}" dir="auto"></label>
          <div class="fld"><span>${t('Main colour', 'اللون الأساسي')}</span>
            <div class="swatches">${SWATCHES.map((c) => `<button type="button" class="sw-c${c === color ? ' on' : ''}" style="background:${c}" data-c="${c}" aria-label="${c}"></button>`).join('')}
              <label class="sw-c pick" title="${t('Any colour', 'أي لون')}"><input type="color" value="${esc(color)}" data-pick></label></div></div>
          <div class="preview" data-prev><span class="pv-logo"></span><b data-pv-name>${esc(s.brand_name || 'Rise')}</b><span class="pv-btn">${t('Start free', 'ابدأ مجاناً')}</span></div>
          <div class="row-btns"><button class="btn btn-accent" data-look>${t('Save', 'حفظ')}</button></div>
        </div>
      </section>
      <section class="card pad">
        <div class="card-head"><h2>${t('Changed texts', 'النصوص المعدّلة')}</h2>
          <div class="seg-s" data-tlang><button class="${LANG === 'ar' ? 'on' : ''}" data-l="ar">العربية · ${rows('ar').length}</button><button class="${LANG === 'en' ? 'on' : ''}" data-l="en">English · ${rows('en').length}</button></div></div>
        <ul class="tx-list" data-tx>${list(LANG)}</ul>
      </section>`;
    let shown = LANG;
    const prev = () => { const p = $('[data-prev]', view); p.style.setProperty('--c', color); $('[data-pv-name]', view).textContent = $('[data-k=brand_name]', view).value || 'Rise'; };
    prev();
    $('[data-k=brand_name]', view).oninput = prev;
    view.querySelector('.swatches').onclick = (e) => { const b = e.target.closest('[data-c]'); if (!b) return; color = b.dataset.c; $$('.sw-c', view).forEach((x) => x.classList.toggle('on', x === b)); prev(); };
    $('[data-pick]', view).oninput = (e) => { color = e.target.value; $$('.sw-c', view).forEach((x) => x.classList.remove('on')); e.target.parentElement.classList.add('on'); prev(); };
    $('[data-look]', view).onclick = async (e) => {
      await busy(e.currentTarget, () => rpc('admin_settings_save', { p: { brand_name: $('[data-k=brand_name]', view).value.trim() || 'Rise', accent_color: color } }));
      toast(t('Saved — the site shows the new look now', 'انحفظ — الموقع صار بالشكل الجديد'));
    };
    $('[data-tlang]', view).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; shown = b.dataset.l; $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b)); $('[data-tx]', view).innerHTML = list(shown); };
    $('[data-tx]', view).onclick = async (e) => {
      const b = e.target.closest('[data-undo-key]'); if (!b) return;
      const nt = await busy(b, () => rpc('admin_texts_save', { p_lang: b.dataset.undoLang, p: { [b.dataset.undoKey]: null } }));
      texts.ar = nt.ar || {}; texts.en = nt.en || {};
      $('[data-tx]', view).innerHTML = list(shown); toast(t('Back to the original text', 'رجع النص الأصلي'));
    };
  };

  /* ══ Site settings ══ */
  const FIELDS = [
    [t('Credits', 'الرصيد'), [
      ['weekly_free', 'int', t('Free credits every Monday', 'رصيد المجاني كل اثنين')],
      ['weekly_plus', 'int', t('Plus credits every Monday', 'رصيد Plus كل اثنين')],
      ['credits_per_dollar', 'int', t('Credits per $1', 'كم رصيد لكل دولار')],
      ['credit_min_usd', 'money', t('Smallest top-up', 'أقل شحن')],
      ['credit_max_usd', 'money', t('Largest top-up', 'أكبر شحن')]]],
    [t('Plan prices (USD)', 'أسعار الباقات (دولار)'), [
      ['price_plus', 'money', t('Plus · month', 'Plus · شهر')], ['price_plus_half', 'money', t('Plus · 6 months', 'Plus · 6 شهور')], ['price_plus_year', 'money', t('Plus · year', 'Plus · سنة')],
      ['price_premium', 'money', t('Premium · month', 'Premium · شهر')], ['price_premium_half', 'money', t('Premium · 6 months', 'Premium · 6 شهور')], ['price_premium_year', 'money', t('Premium · year', 'Premium · سنة')],
      ['trial_days', 'int', t('Premium trial days', 'أيام تجربة Premium')]]],
    [t('Site', 'الموقع'), [
      ['announcement', 'text', t('Announcement bar', 'شريط الإعلان'), t('Empty = hidden', 'فاضي = مخفي')],
      ['maintenance', 'bool', t('Maintenance mode', 'وضع الصيانة'), t('Pauses video processing for everyone', 'يوقف معالجة المقاطع للكل')],
      ['maintenance_text', 'text', t('Maintenance message', 'رسالة الصيانة')],
      ['signups_open', 'bool', t('Open for new members', 'مفتوح لأعضاء جدد')],
      ['tiktok_post', 'bool', t('Post to TikTok for everyone', 'النشر في تيك توك للكل'), t('Off = only admins see the button and page', 'مقفل = الزر والصفحة للأدمن بس')],
      ['default_method', 'method', t('Default TikTok method', 'طريقة تيك توك الافتراضية')],
      ['max_file_mb', 'int', t('Largest file (MB)', 'أكبر حجم ملف (ميقا)')]]],
    [t('Contact & links', 'التواصل والروابط'), [
      ['support_email', 'text', t('Support email', 'إيميل الدعم')],
      ['discord_invite', 'text', t('Discord invite link', 'رابط ديسكورد'), t('Empty = hidden', 'فاضي = مخفي')],
      ['site_url', 'text', t('Site address', 'رابط الموقع'), t('Where buyers return after paying', 'وين يرجع المشتري بعد الدفع')],
      ['verified_videos', 'lines', t('Verified TikTok videos', 'مقاطع تيك توك موثقة'), t('One link per line', 'رابط بكل سطر')]]]
  ];
  VIEWS.settings = async (view, live) => {
    const s = await rpc('admin_settings');
    if (!live()) return;
    const input = ([k, type, label, help]) => {
      const v = s[k];
      let ctl;
      if (type === 'bool') ctl = sw(k, v);
      else if (type === 'lines') ctl = `<textarea data-k="${k}" rows="3" dir="ltr" spellcheck="false">${esc((v || []).join('\n'))}</textarea>`;
      else if (type === 'method') ctl = `<select data-k="${k}">${[['timecode', 'Prism 3.5 · iPhone'], ['frames', 'Prism 3.0 · Editor'], ['clean', 'Clean MP4']].map(([m, l]) => `<option value="${m}" ${v === m ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
      else ctl = `<input data-k="${k}" value="${esc(v ?? '')}" ${type === 'text' ? 'dir="auto"' : `type="number" inputmode="decimal" step="${type === 'money' ? '0.01' : '1'}" min="0" dir="ltr"`}>`;
      return type === 'bool'
        ? `<label class="sw-row set"><span><b>${label}</b>${help ? `<small>${help}</small>` : ''}</span>${ctl}</label>`
        : `<label class="fld ${type === 'lines' || k === 'announcement' || k === 'maintenance_text' ? 'wide' : ''}"><span>${label}${help ? ` <em>${help}</em>` : ''}</span>${type === 'money' ? `<span class="pre" dir="ltr">$${ctl}</span>` : ctl}</label>`;
    };
    view.innerHTML = `<form class="settings" data-form>${FIELDS.map(([title, f]) => `<section class="card pad"><h2>${title}</h2><div class="fields">${f.map(input).join('')}</div></section>`).join('')}
      <div class="savebar" data-bar><span>${t('You have unsaved changes', 'عندك تعديلات ما انحفظت')}</span><button type="button" class="btn btn-ghost btn-sm" data-undo>${t('Undo', 'تراجع')}</button><button class="btn btn-accent btn-sm">${t('Save', 'حفظ')}</button></div></form>`;
    const form = $('[data-form]', view), bar = $('[data-bar]', view);
    const types = Object.fromEntries(FIELDS.flatMap(([, f]) => f.map(([k, ty]) => [k, ty])));
    const read = (el) => {
      const ty = types[el.dataset.k];
      if (ty === 'bool') return el.checked;
      if (ty === 'lines') return el.value.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
      if (ty === 'int') return Math.round(+el.value || 0);
      if (ty === 'money') return Math.round((+el.value || 0) * 100) / 100;
      return el.value.trim();
    };
    const changed = () => Object.fromEntries($$('[data-k]', form).map((el) => [el.dataset.k, read(el)]).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(s[k])));
    form.addEventListener('input', () => bar.classList.toggle('on', Object.keys(changed()).length > 0));
    $('[data-undo]', view).onclick = () => go('settings', true);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const p = changed(); if (!Object.keys(p).length) return;
      await busy($('button:last-child', bar), () => rpc('admin_settings_save', { p }));
      toast(t('Saved — the site uses the new settings now', 'انحفظ — الموقع صار يستخدم الإعدادات الجديدة')); go('settings', true);
    };
  };

  /* a readable device name from the browser's user agent */
  function device(ua) {
    ua = ua || '';
    const ios = /iPhone|iPad|iPod/.test(ua) && (ua.match(/OS (\d+)[_.](\d+)/) || []);
    const os = ios ? `${/iPad/.test(ua) ? 'iPad' : 'iPhone'} · iOS ${ios[1]}.${ios[2]}` : /Android (\d+)/.test(ua) ? `Android ${RegExp.$1}` : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : 'Other';
    const br = /CriOS|Chrome\//.test(ua) && !/Edg/.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Edg/.test(ua) ? 'Edge' : /Safari/.test(ua) ? 'Safari' : /AppleWebKit/.test(ua) ? 'App (WebView)' : '?';
    return `${os} · ${br}`;
  }
  const DEVK = { 'process-error': ['bad', t('Failed', 'فشل')], 'file-error': ['bad', t('File unreadable', 'ملف ما انقرأ')], js: ['warn', t('Page error', 'خطأ بالصفحة')], promise: ['warn', t('Page error', 'خطأ بالصفحة')], done: ['good', t('Done', 'تم')] };
  function devList(rows) {
    if (!rows.length) return `<p class="empty">${t('No reports yet.', 'ما فيه تقارير للحين.')}</p>`;
    return `<ul class="dev-list">${rows.map((r) => {
      const k = DEVK[r.kind] || ['off', r.kind], d = r.detail || {};
      const file = d.codec ? `${d.codec}${d.rawCodec && d.rawCodec !== 'avc1' ? ` (${d.rawCodec})` : ''} · ${d.w}×${d.h} · ${d.fps} fps · ${d.mb} MB${d.boost ? ' · ' + t('converted', 'تحويل') : ''}` : d.ext ? `${d.ext || '?'} · ${d.type || t('no type', 'بدون نوع')} · ${d.mb} MB` : '';
      return `<li class="dev-row"><span class="pill ${k[0]}">${k[1]}</span><span class="dev-main"><b dir="ltr">${esc(device(r.ua))}</b><small dir="ltr">${esc(r.kind === 'done' ? file : (r.message || ''))}</small>${r.kind !== 'done' && file ? `<small dir="ltr">${esc(file)}</small>` : ''}
        <pre dir="ltr">${esc(JSON.stringify(Object.assign({ page: r.page, user: r.email || null, ua: r.ua }, d), null, 1))}</pre></span><time>${ago(r.at)}</time></li>`;
    }).join('')}</ul>`;
  }

  /* ══ Server ══ */
  VIEWS.server = async (view, live) => {
    const [s, log, dev] = await Promise.all([rpc('admin_server'), rpc('admin_audit', { p_limit: 40 }), rpc('admin_logs', { p_limit: 60 }).catch(() => [])]);
    if (!live()) return;
    const h = health(s), used = pct(s.db_bytes, s.db_limit), left = Math.max(0, s.db_limit - s.db_bytes);
    const conn = pct(s.connections, s.max_connections || 60);
    view.innerHTML = `
      <section class="grid-2">
        <div class="card pad health ${h.cls}">
          <div class="card-head"><h2>${t('Database', 'قاعدة البيانات')}</h2><span class="pill ${h.cls}"><i class="dot ${h.cls}"></i>${h.label}</span></div>
          <div class="gauge"><b>${bytes(left)}</b><span>${t('free of 500 MB', 'فاضية من 500 ميقا')}</span></div>
          <span class="meter lg"><span style="width:${Math.max(used, 1)}%"></span></span>
          <p class="dim">${h.note} ${t(`${used}% used · ${bytes(s.db_bytes)}`, `مستخدم ${used}% · ${bytes(s.db_bytes)}`)}</p>
          <div class="facts4">
            <div><small>${t('Connections', 'الاتصالات')}</small><b>${s.connections}<i>/${s.max_connections || '—'}</i></b><span class="meter xs"><span style="width:${Math.max(conn, 1)}%"></span></span></div>
            <div><small>${t('Cache hits', 'قراءة من الذاكرة')}</small><b>${s.cache_hit ?? '—'}<i>%</i></b></div>
            <div><small>${t('Activity log', 'سجل النشاط')}</small><b>${num(s.audit_rows)}</b></div>
            <div><small>Postgres</small><b>${esc(String(s.pg_version).split(' ')[0])}</b></div>
          </div>
        </div>
        <div class="card pad">
          <div class="card-head"><h2>${t('Tables', 'الجداول')}</h2><span class="dim">${t('rows · size', 'سجلات · حجم')}</span></div>
          <ul class="tables">${(s.tables || []).map((tb) => `<li><code>${esc(tb.name)}</code><span class="bar-s"><span style="width:${Math.max(2, (tb.bytes / Math.max(...s.tables.map((x) => x.bytes))) * 100)}%"></span></span><b>${num(tb.rows)}</b><small>${bytes(tb.bytes)}</small></li>`).join('')}</ul>
          <p class="dim small">${t('Videos are processed on each visitor\'s own device, so they never take server space. Only accounts, payments and logs are stored.', 'المقاطع تتعالج في جهاز الزائر نفسه، فما تاخذ أي مساحة من السيرفر. اللي ينحفظ بس الحسابات والمدفوعات والسجلات.')}</p>
        </div>
      </section>
      <div class="sec-head"><h2>${t('Maintenance', 'الصيانة')}</h2></div>
      <section class="actions">
        <div class="card act-card"><span class="act-ic">${I.bolt}</span><div><b>${t('Optimise database', 'حسّن قاعدة البيانات')}</b><small>${t('Refreshes table statistics so queries stay fast.', 'يحدّث إحصائيات الجداول عشان يبقى سريع.')}</small></div><button class="btn btn-ghost btn-sm" data-analyze>${t('Run', 'شغّل')}</button></div>
        <div class="card act-card"><span class="act-ic">${I.rocket}</span><div><b>${t('Push an update', 'انشر تحديث')}</b><small>${t('Every visitor and installed app reloads the newest files on their next visit.', 'كل زائر وكل تطبيق مثبّت يحمّل آخر نسخة بزيارته الجاية.')}</small></div><button class="btn btn-ghost btn-sm" data-push>${t('Push', 'انشر')}</button></div>
        <div class="card act-card wide"><span class="act-ic">${I.trash}</span><div><b>${t('Clean up old data', 'نظّف البيانات القديمة')}</b><small>${t('Frees space without touching accounts or paid payments.', 'يفضّي مساحة بدون ما يلمس الحسابات أو العمليات المدفوعة.')}</small></div>
          <div class="purge"><select data-kind><option value="jobs">${t('Video history', 'سجل المقاطع')}</option><option value="audit">${t('Activity log', 'سجل النشاط')}</option><option value="payments">${t('Failed / abandoned payments', 'عمليات فاشلة أو متروكة')}</option></select>
            <label class="pre">${t('older than', 'أقدم من')}<input type="number" min="0" value="30" data-days inputmode="numeric">${t('days', 'يوم')}</label><button class="btn btn-ink btn-sm" data-purge>${t('Clean up', 'نظّف')}</button></div></div>
      </section>
      <section class="card pad danger">
        <div><b>${t('Delete all video history', 'احذف سجل المقاطع كامل')}</b><small>${t('Removes every processing record. Counters on the site start again from zero. Cannot be undone.', 'يمسح كل سجلات المعالجة والعدّادات في الموقع ترجع من الصفر. ما تقدر ترجعها.')}</small></div>
        <button class="btn btn-danger btn-sm" data-wipe>${t('Delete everything', 'احذف الكل')}</button>
      </section>
      <section class="card pad" data-devlogs><div class="card-head"><h2>${t('Device reports', 'تقارير الأجهزة')}</h2>
        <div class="row-mini"><span class="dim small">${t('Errors and finished jobs from visitors’ phones — no videos, no personal data', 'الأخطاء والعمليات من جوالات الزوار — بدون مقاطع ولا بيانات شخصية')}</span>${dev.length ? `<button class="btn btn-ghost btn-sm" data-clearlogs>${t('Clear', 'امسح')}</button>` : ''}</div></div>
        ${devList(dev)}</section>
      <section class="card pad"><div class="card-head"><h2>${t('Activity log', 'سجل النشاط')}</h2></div>${logList(log)}</section>`;
    const cl = $('[data-clearlogs]', view);
    if (cl) cl.onclick = async () => { await busy(cl, () => rpc('admin_logs_clear')); toast(t('Reports cleared', 'انمسحت التقارير')); go('server', true); };
    $$('.dev-row', view).forEach((r) => (r.onclick = () => r.classList.toggle('open')));
    $('[data-analyze]', view).onclick = (e) => busy(e.currentTarget, () => rpc('admin_analyze')).then(() => { toast(t('Database optimised', 'تم تحسين قاعدة البيانات')); go('server', true); });
    $('[data-push]', view).onclick = async (e) => {
      if (!(await ask({ title: t('Push an update to everyone?', 'تنشر التحديث للكل؟'), text: t('Visitors get the newest version of the site on their next page load.', 'الزوار بيجيهم آخر نسخة من الموقع أول ما يفتحون صفحة.'), ok: t('Push update', 'انشر التحديث') }))) return;
      await busy(e.currentTarget, () => rpc('admin_push_update')); toast(t('Update pushed', 'انتشر التحديث'));
    };
    $('[data-purge]', view).onclick = async (e) => {
      const kind = $('[data-kind]', view).value, days = Math.max(0, +$('[data-days]', view).value || 0);
      const what = $('[data-kind]', view).selectedOptions[0].textContent;
      if (!(await ask({ title: t('Clean up?', 'تنظف؟'), text: t(`${what} older than ${days} days will be deleted.`, `${what} الأقدم من ${days} يوم بينحذف.`), ok: t('Clean up', 'نظّف'), danger: true }))) return;
      const r = await busy(e.currentTarget, () => rpc('admin_purge', { p_kind: kind, p_days: days }));
      toast(t(`Deleted ${num(r.deleted)} rows`, `انحذف ${num(r.deleted)} سجل`)); go('server', true);
    };
    $('[data-wipe]', view).onclick = async (e) => {
      if (!(await ask({ title: t('Delete all video history?', 'تحذف سجل المقاطع كامل؟'), text: t('This cannot be undone.', 'هذا ما يتراجع عنه.'), ok: t('Delete', 'احذف'), danger: true, typed: 'DELETE' }))) return;
      const r = await busy(e.currentTarget, () => rpc('admin_purge', { p_kind: 'all_jobs', p_days: 0 }));
      toast(t(`Deleted ${num(r.deleted)} rows`, `انحذف ${num(r.deleted)} سجل`)); go('server', true);
    };
  };

  /* ── start ── */
  async function boot() {
    if (!API) return notConnected();
    const err = API.takeFlag('rise.authError');
    if (!API.signedIn()) return login(err);
    try { me = await rpc('me'); } catch (e) { if (e.status === 401) { await API.signOut(); return login(); } return screen(`<h1>${t('Server unreachable', 'السيرفر ما يرد')}</h1><p>${esc(e.message)}</p><button class="btn btn-accent btn-block" onclick="location.reload()">${t('Try again', 'جرّب مرة ثانية')}</button>`); }
    if (!me) { await API.signOut(); return login(); }
    if (!me.is_admin) return noAccess();
    shell();
    go(location.hash.slice(1) || QS.get('tab') || 'overview');
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) document.documentElement.classList.add('standalone');
  boot();
})();
