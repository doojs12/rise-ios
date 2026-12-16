/* Rise — shared runtime: chrome (nav/footer/modals), account & credits, recent files, live data. */
(function () {
  'use strict';
  const C = window.RAISE_CONFIG;
  const API = window.RiseAPI || null; // set when config.js points at a Supabase project

  /* ── site settings from the dashboard: last known copy now, a fresh one in the background ── */
  const PUBKEY = 'rise.public.v1';
  C.prices = C.prices || { plus: 4.99, premium: 9.99 };
  function applyRemote(cfg) {
    const s = (cfg && cfg.settings) || {}, num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
    C.weeklyCredits = { free: num(s.weekly_free, C.weeklyCredits.free), plus: num(s.weekly_plus, C.weeklyCredits.plus), premium: Infinity };
    C.creditsPerDollar = num(s.credits_per_dollar, C.creditsPerDollar);
    C.maxFileBytes = num(s.max_file_mb, C.maxFileBytes / 1048576) * 1048576;
    C.prices = { plus: num(s.price_plus, C.prices.plus), premium: num(s.price_premium, C.prices.premium) };
    C.trialDays = num(s.trial_days, 3);
    C.priceTable = { plus_half: num(s.price_plus_half, 24.99), plus_year: num(s.price_plus_year, 44.99), premium_half: num(s.price_premium_half, 49.99), premium_year: num(s.price_premium_year, 89.99) };
    C.appBuild = s.app_build || '';
    if (typeof s.support_email === 'string' && s.support_email) C.supportEmail = s.support_email;
    if (typeof s.discord_invite === 'string') C.discordInvite = s.discord_invite;
    if (Array.isArray(s.verified_videos)) C.verified = s.verified_videos;
    if (typeof s.default_method === 'string') C.defaultMethod = s.default_method;
    C.maintenance = !!s.maintenance; C.maintenanceText = s.maintenance_text || '';
    C.announcement = s.announcement || ''; C.signupsOpen = s.signups_open !== false;
    C.tiktokPost = s.tiktok_post === true; // Post to TikTok for everyone; off = admins only
    C.gateways = (cfg && cfg.gateways) || [];
    if (typeof s.brand_name === 'string' && s.brand_name.trim()) C.brand = s.brand_name.trim();
    if (typeof s.accent_color === 'string' && /^#[0-9a-f]{6}$/i.test(s.accent_color)) C.accent = s.accent_color;
    C.texts = (s.texts && typeof s.texts === 'object') ? s.texts : {};
    paintAccent();
  }
  // the Dune theme (dune.css) owns the colours; a brand colour saved for the old look must not paint over the sand
  function paintAccent() {
    const st = document.documentElement.style;
    ['--accent', '--accent-deep', '--accent-soft', '--grad'].forEach((k) => st.removeProperty(k));
  }
  if (API) { try { const c = JSON.parse(localStorage.getItem(PUBKEY)); if (c) applyRemote(c); } catch {} }
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const BASE = new WeakMap(); // text node → the site's own text, so the editor always edits the original
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ── platform: phones get a share-first save on iOS and a direct download on Android ── */
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || /[?&]ios=1/.test(location.search);
  const ANDROID = /Android/i.test(navigator.userAgent);
  const PHONE = IOS || ANDROID;

  /* save a finished video the way each phone expects: iOS has no real downloads folder flow, so the
     share sheet is the way in (Save to Files / Save Video); Android and desktop download directly.
     The file is always handed over as video/mp4 with an .mp4 name so Photos, Files and TikTok take it. */
  const mp4Name = (name) => (String(name || 'rise-video').replace(/\.(mp4|mov|m4v|3gp)$/i, '') || 'rise-video') + '.mp4';
  const shareableFile = (blob, name) => {
    try {
      const f = new File([blob], mp4Name(name), { type: 'video/mp4' });
      return navigator.canShare && navigator.canShare({ files: [f] }) ? f : null;
    } catch { return null; }
  };
  async function shareVideo(blob, name) {
    const f = shareableFile(blob, name);
    if (!f) return false;
    try { await navigator.share({ files: [f] }); return true; }
    catch (e) { return !!(e && e.name === 'AbortError'); } // user closed the sheet: not a failure
  }
  function downloadVideo(blob, name) {
    const u = URL.createObjectURL(blob.type === 'video/mp4' ? blob : blob.slice(0, blob.size, 'video/mp4'));
    const a = document.createElement('a');
    a.href = u; a.download = mp4Name(name); a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000); // iOS may take a while to start the download
    return true;
  }
  // primary save for the platform; returns 'share' | 'download'
  async function saveVideo(blob, name) {
    if (IOS && await shareVideo(blob, name)) return 'share';
    downloadVideo(blob, name);
    return 'download';
  }

  // the mark: the RISE wordmark
  const LOGO = `<img class="mark wm" src="assets/rise-wordmark.png" alt="" width="1992" height="546">`;
  const ICON = {
    discord: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18 18 0 0 0-5.6 0L8.6 3a19.6 19.6 0 0 0-4.9 1.5C.6 9.1-.3 13.6.1 18.1a19.8 19.8 0 0 0 6 3l1.3-2.1a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12.2 0l.5.4-2 1 1.3 2.1a19.7 19.7 0 0 0 6-3c.5-5.2-.9-9.7-3.6-13.7ZM8 15.3c-1.2 0-2.2-1.1-2.2-2.4S6.8 10.5 8 10.5s2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z"/></svg>',
    google: '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2-1.9 3.3-4.7 3.3-8Z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8Z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4Z"/></svg>',
    telegram: '<svg viewBox="0 0 24 24" fill="#29a9eb"><path d="M21.9 4.3 18.7 19.5c-.2 1-.9 1.3-1.7.8l-4.8-3.6-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.4-.1-.6-.6-.2L6.5 13.2 1.8 11.7c-1-.3-1-1 .2-1.5L20.6 3c.9-.3 1.6.2 1.3 1.3Z"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3Z"/></svg>'
  };

  const PAGES = [['index.html', 'Home'], ['optimizer.html', 'Optimizer'], ['studio.html', 'Studio'], ['tiktok.html', 'Post'], ['shop.html', 'Pricing'], ['analytics.html', 'Analyzer']];
  // the phone menu: every page with an icon and one line on what it is for
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const DRAWER = [
    ['index.html', 'Home', 'Overview of Rise', svg('<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>')],
    ['optimizer.html', 'Optimizer', 'Optimize a video', svg('<rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10.5 5-3v9l-5-3"/>')],
    ['studio.html', 'Prism Studio', 'Make the picture better', svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" stroke="none"/>')],
    ['tiktok.html', 'Post to TikTok', 'Sign in and post from Rise', svg('<path d="M15 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M15 3c.4 2.4 2 4 4.5 4.3"/>')],
    ['shop.html', 'Pricing', 'Plans & credits', svg('<path d="M3 9.5 12 4l9 5.5-9 5.5z"/><path d="m3 14.5 9 5.5 9-5.5"/>')],
    ['analytics.html', 'Analyzer', 'Check any video', svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>')]
  ];
  const GUIDES = [['guide.html', 'Upload guide'], ['why-is-my-video-blurry.html', 'Why is my video blurry?'], ['60fps-upload.html', '60fps upload'], ['export-settings.html', 'Export settings'], ['4k-120fps-upload.html', '4K & 120fps']];
  // hosts like Cloudflare Pages serve /optimizer for optimizer.html
  const here = ((location.pathname.split('/').pop() || 'index').replace(/\.html$/, '') + '.html').toLowerCase();

  /* ── language: English is authored in the pages; Arabic is applied by i18n-ar.js ── */
  const LKEY = 'raise.lang';
  const LANG = (() => { try { const s = localStorage.getItem(LKEY); if (s === 'ar' || s === 'en') return s; } catch {} return /^ar\b/i.test(navigator.language || '') ? 'ar' : 'en'; })();
  const root = document.documentElement;
  root.lang = LANG; root.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  if (LANG === 'ar') {
    root.classList.add('i18n-pending'); // hidden until translated, so English never flashes
    const s = document.createElement('script'); s.src = 'assets/i18n-ar.js'; document.head.appendChild(s);
    setTimeout(() => root.classList.remove('i18n-pending'), 2000);
  }
  const LOCALE = LANG === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : undefined;
  /* ── currency: prices are set in US dollars and shown in the visitor's own — the Gulf currencies are pegged to the
     dollar, so the conversion is fixed. Picked from the time zone, or by hand from the language menu. ── */
  const CUR = { USD: 1, SAR: 3.75, AED: 3.6725, KWD: 0.307, QAR: 3.64, BHD: 0.376, OMR: 0.3845 };
  const CURKEY = 'rise.cur';
  const CURRENCY = (() => {
    try { const s = localStorage.getItem(CURKEY); if (CUR[s]) return s; } catch {}
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
    return { 'Asia/Riyadh': 'SAR', 'Asia/Dubai': 'AED', 'Asia/Kuwait': 'KWD', 'Asia/Qatar': 'QAR', 'Asia/Bahrain': 'BHD', 'Asia/Muscat': 'OMR' }[tz] || 'USD';
  })();
  // a dollar price in the chosen currency: "$9.99", "SAR 37.46" / "37.46 ر.س." (the three-decimal dinars keep three)
  function money(usd, cur = CURRENCY) {
    const v = (+usd || 0) * CUR[cur];
    if (cur === 'USD') return '$' + v.toFixed(2).replace(/\.00$/, ''); // "$20" in both languages, as before
    try { return new Intl.NumberFormat(LANG === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { style: 'currency', currency: cur, currencyDisplay: cur === 'USD' ? 'narrowSymbol' : 'symbol' }).format(v); }
    catch { return cur + ' ' + v.toFixed(2); }
  }
  function moneyParts(usd, cur = CURRENCY) {
    const v = (+usd || 0) * CUR[cur], d = cur === 'KWD' || cur === 'BHD' || cur === 'OMR' ? 3 : 2;
    return cur === 'USD' ? { num: '$' + v.toFixed(2).replace(/\.00$/, ''), sym: '' } : { num: v ? v.toFixed(d) : '0', sym: cur };
  }
  /* ── dark by default (the premium look); light when the visitor picks it ── */
  const THEME_ICONS = '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg><svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>';
  const themeBtn = (cls) => `<button class="btn btn-sm btn-ghost theme-btn ${cls}" data-theme-toggle aria-label="Dark mode" title="Dark mode">${THEME_ICONS}</button>`;
  function setTheme(t, remember) {
    t = 'dark'; // the Dune theme has one look
    root.dataset.theme = t;
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t === 'dark' ? '#100a0d' : '#100a0d';
    if (remember) { try { localStorage.setItem('rise.theme', t); } catch {} }
  }
  const langBtn = (cls) => `<button class="btn btn-sm btn-ghost lang-btn ${cls}" data-lang aria-label="Language" title="Language">${LANG === 'ar' ? 'EN' : 'ع'}</button>`;

  /* ── account & credits (local; swap for /api/me when a backend exists) ── */
  const KEY = 'raise.account.v1';
  const safe = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  function mondayKey(d = new Date()) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
    return x.toISOString().slice(0, 10);
  }
  function nextMonday() { const d = new Date(mondayKey() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7); return d; }
  /* server account: the profile from the database, cached so every page paints instantly */
  const PKEY = 'rise.profile.v1';
  const toAcct = (p) => p && { name: p.name || (p.email || '').split('@')[0] || 'Creator', email: p.email, provider: 'Rise', plan: p.plan, planUntil: p.plan_until,
    weekly: p.weekly, bonus: p.bonus, videos: p.videos, bytes: +p.bytes || 0, isAdmin: !!p.is_admin, banned: !!p.banned, since: Date.parse(p.created_at),
    avatar: p.avatar || null, providerAvatar: p.provider_avatar || null };
  // a picture chosen before the server could store it is kept on this device, per account
  const AVKEY = 'rise.avatar.local';
  const ServerAccount = {
    get() { return API.signedIn() ? safe.get(PKEY) : null; },
    save(p) { if (p) safe.set(PKEY, toAcct(p)); emit(); },
    async sync() {
      if (!API.signedIn()) { try { localStorage.removeItem(PKEY); } catch {} return null; }
      try { const p = await API.rpc('me'); if (!p) { await this.signOut(); return null; } this.save(p); return this.get(); }
      catch (e) { if (e.status === 401) await this.signOut(); return this.get(); }
    },
    signIn(provider) { API.signInWith(provider); },
    async signOut() { await API.signOut(); try { localStorage.removeItem(PKEY); } catch {} emit(); },
    credits() { const a = this.get(); if (!a) return 0; return a.plan === 'premium' || a.isAdmin ? Infinity : a.weekly + a.bonus; },
    canSpend(n) { return this.credits() >= n; },
    // → job id when charged, false when short of credits; throws with the server's reason otherwise
    async spend(n, bytes, method) {
      const r = await API.rpc('spend_credits', { p_cost: n, p_bytes: bytes || 0, p_method: method || null });
      if (!r.ok) { this.sync(); return false; }
      this.save(r); return r.job;
    },
    async refund(n, job) { if (job) this.save(await API.rpc('refund_job', { p_job: job })); },
    update() {},
    // name and picture; if the server doesn't take the picture yet, it stays on this device
    async updateProfile({ name, avatar, clear } = {}) {
      try { this.save(await API.rpc('update_my_profile', { p_name: name ?? null, p_avatar: avatar ?? null, p_clear_avatar: !!clear })); try { localStorage.removeItem(AVKEY); } catch {} return true; }
      catch (e) {
        if (name != null) throw e;
        try { if (clear) localStorage.removeItem(AVKEY); else localStorage.setItem(AVKEY, JSON.stringify({ email: (this.get() || {}).email, avatar })); } catch {}
        emit(); return true;
      }
    },
    async deleteAccount() { await API.rpc('delete_my_account'); await this.signOut(); }
  };
  const LocalAccount = {
    get() {
      const a = safe.get(KEY);
      if (!a) return null;
      const wk = mondayKey();
      if (a.weekKey !== wk) { a.weekKey = wk; a.weekly = C.weeklyCredits[a.plan] === Infinity ? 0 : C.weeklyCredits[a.plan]; safe.set(KEY, a); }
      return a;
    },
    signIn(name, provider) {
      const a = { name: name || 'Creator', provider, plan: 'free', weekly: C.weeklyCredits.free, weekKey: mondayKey(), bonus: 0, since: Date.now(), videos: 0, bytes: 0 };
      safe.set(KEY, a); emit(); return a;
    },
    signOut() { try { localStorage.removeItem(KEY); } catch {} emit(); },
    credits() { const a = this.get(); if (!a) return 0; return a.plan === 'premium' ? Infinity : a.weekly + a.bonus; },
    canSpend(n) { return this.credits() >= n; },
    spend(n, bytes) {
      const a = this.get(); if (!a) return false;
      if (a.plan !== 'premium') {
        if (a.weekly + a.bonus < n) return false;
        const w = Math.min(a.weekly, n); a.weekly -= w; a.bonus -= n - w;
      }
      a.videos = (a.videos || 0) + 1; a.bytes = (a.bytes || 0) + (bytes || 0);
      safe.set(KEY, a); emit(); return true;
    },
    refund(n) { const a = this.get(); if (!a || a.plan === 'premium') return; a.bonus += n; safe.set(KEY, a); emit(); },
    update(patch) { const a = this.get(); if (!a) return; Object.assign(a, patch); safe.set(KEY, a); emit(); },
    async updateProfile({ name, avatar, clear } = {}) { const p = {}; if (name != null) p.name = name; if (clear) p.avatar = null; else if (avatar) p.avatar = avatar; this.update(p); return true; },
    async deleteAccount() { this.signOut(); }
  };

  /* profile pictures: twelve pixel presets in the site's colours (a symmetric 5×5 dot pattern each), an uploaded
     photo, or the sign-in provider's picture */
  const AV_COL = [['#f7d6de', '#c97f97'], ['#dbe7ff', '#5f86d6'], ['#ececef', '#8e8e95'], ['#ffe1c2', '#e8703d'], ['#d6f2e3', '#3f9e72'], ['#e6dcff', '#7c5cc9'],
    ['#fff2b8', '#d9a21b'], ['#ffd6cf', '#d84736'], ['#cff3f6', '#2c9aa8'], ['#f2c4cf', '#9b2f52'], ['#e9e3da', '#6b5d4d'], ['#d9d4ff', '#3d3a9e']];
  function presetAvatar(n) {
    const [a, b] = AV_COL[(n - 1) % 12];
    let s = n * 7919 + 13, dots = '';
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) if (rnd() > 0.45) for (const cx of x === 2 ? [2] : [x, 4 - x]) dots += `<circle cx="${14 + cx * 9}" cy="${14 + y * 9}" r="3.3"/>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><g fill="#1a0f13" fill-opacity=".78">${dots}</g></svg>`);
  }
  const hashN = (t) => { let h = 0; for (const c of String(t || 'rise')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 12) + 1; };
  function avatarSrc(a) {
    if (!a) return presetAvatar(1);
    let v = a.avatar;
    try { const l = JSON.parse(localStorage.getItem(AVKEY)); if (l && l.email === a.email && l.avatar) v = l.avatar; } catch {}
    if (v && v.startsWith('data:image/')) return v;
    if (v && /^px:\d+$/.test(v)) return presetAvatar(+v.slice(3));
    if (a.providerAvatar) return a.providerAvatar;
    return presetAvatar(hashN(a.email || a.name));
  }
  // a photo the user picks is cropped square and shrunk to 128 px before it goes anywhere
  async function shrinkPhoto(file) {
    const bmp = await createImageBitmap(file);
    const side = Math.min(bmp.width, bmp.height), c = document.createElement('canvas'); c.width = c.height = 128;
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
    let url = c.toDataURL('image/webp', 0.82);
    if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', 0.82);
    return url;
  }
  const Account = API ? ServerAccount : LocalAccount;
  // Post to TikTok is shown to admins always, and to everyone once the dashboard switch is on
  const tiktokVisible = () => !!(C.tiktokPost || (Account.get() && Account.get().isAdmin));
  const navPages = (list) => list.filter(([h]) => h !== 'tiktok.html' || tiktokVisible());
  let navTiktok = tiktokVisible();
  function repaintNav() {
    $$('.nav-links > a').forEach((a) => a.remove());
    $('.nav-links') && $('.nav-links').insertAdjacentHTML('afterbegin', navPages(PAGES).map(([h, t]) => `<a href="${h}" class="${h === here ? 'on' : ''}">${t}</a>`).join(''));
    const dr = $('.dr-main');
    if (dr) dr.innerHTML = navPages(DRAWER).map(([h, t]) => `<a href="${h}" class="${h === here ? 'on' : ''}">${t}</a>`).join('');
    applyTexts();
  }
  const listeners = [];
  function emit() { listeners.forEach((f) => f(Account.get())); paintAccount(); }

  /* ── recent optimizations (IndexedDB, 4 days) ─────────────────────────────
     Metadata and file bytes live in separate stores: listing never pulls whole
     videos into memory (on a phone that used to mean gigabytes), a file is read
     only when the user actually saves or posts it. Phones keep less: newest 4,
     ≤400 MB total, and a single file over 250 MB is not stored at all — the
     result on screen still saves normally, it just won't sit in Recent. */
  const Recent = (() => {
    const LIMIT = PHONE ? 4 : 8, BYTES = (PHONE ? 400 : 2048) * 1024 ** 2, AGE = 4 * 864e5;
    const MAX_ONE = PHONE ? 250 * 1024 ** 2 : Infinity;
    let dbp;
    const db = () => dbp || (dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no indexeddb'));
      const r = indexedDB.open('raise', 2);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('recent')) r.result.createObjectStore('recent', { keyPath: 'id' });
        if (!r.result.objectStoreNames.contains('blobs')) r.result.createObjectStore('blobs');
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
    }));
    const tx = async (stores, mode, fn) => {
      const d = await db();
      return new Promise((res, rej) => {
        const t = d.transaction(stores, mode);
        const out = fn(...[].concat(stores).map((s) => t.objectStore(s)));
        t.oncomplete = () => res(out && out.result);
        t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('aborted'));
      });
    };
    async function list() {
      try {
        const all = (await tx('recent', 'readonly', (s) => s.getAll())) || [];
        all.sort((a, b) => b.ts - a.ts);
        const keep = []; let total = 0; const drop = []; const migrate = [];
        for (const r of all) {
          if (Date.now() - r.ts > AGE || keep.length >= LIMIT || total + r.size > BYTES) { drop.push(r.id); continue; }
          if (r.blob) migrate.push(r); // pre-split record: move its bytes out of the metadata store once
          const { blob, ...meta } = r;
          keep.push(meta); total += r.size;
        }
        if (drop.length || migrate.length) await tx(['recent', 'blobs'], 'readwrite', (meta, blobs) => {
          drop.forEach((id) => { meta.delete(id); blobs.delete(id); });
          migrate.forEach((r) => { const { blob, ...m } = r; blobs.put(blob, r.id); meta.put(m); });
        });
        return keep;
      } catch { return []; }
    }
    async function add(rec) {
      try {
        if (!rec || !rec.blob || rec.blob.size > MAX_ONE) return false;
        const { blob, src, ...meta } = rec;
        await tx(['recent', 'blobs'], 'readwrite', (m, b) => { m.put(meta); b.put(blob, rec.id); });
        await list();
        return true;
      } catch { return false; }
    }
    async function get(id) {
      try {
        const meta = await tx('recent', 'readonly', (s) => s.get(id));
        if (!meta) return null;
        if (meta.blob) return meta;
        const blob = await tx('blobs', 'readonly', (s) => s.get(id));
        return blob ? Object.assign({}, meta, { blob }) : null;
      } catch { return null; }
    }
    async function remove(id) { try { await tx(['recent', 'blobs'], 'readwrite', (m, b) => { m.delete(id); b.delete(id); }); } catch {} }
    return { list, add, get, remove };
  })();

  /* ── chrome ───────────────────────────────────────────────────────────── */
  function header() {
    const links = navPages(PAGES).map(([h, t]) => `<a href="${h}" class="${h === here ? 'on' : ''}">${t}</a>`).join('');
    const guides = GUIDES.map(([h, t]) => `<a href="${h}">${t}</a>`).join('');
    // language: one button; the two choices open beneath it
    const langChoices = `<button type="button" data-set-lang="ar" class="${LANG === 'ar' ? 'on' : ''}">العربية</button><button type="button" data-set-lang="en" class="${LANG === 'en' ? 'on' : ''}">English</button>`;
    const curChoices = Object.keys(CUR).map((c) => `<button type="button" data-set-cur="${c}" class="${c === CURRENCY ? 'on' : ''}" translate="no">${c}</button>`).join('');
    return `<header class="nav" id="top"><div class="wrap">
      <a class="brand" href="index.html" aria-label="${C.brand} home">${LOGO}<span>${C.brand}</span></a>
      <nav class="nav-links">${links}<div class="nav-more"><button type="button" aria-haspopup="true"><span>Guides</span><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div class="menu">${guides}<div class="sep"></div><a href="terms.html">Terms</a><a href="privacy.html">Privacy</a><a href="refund.html">Refunds</a></div></div></nav>
      <div class="nav-right">
        <span class="credit-pill" data-user hidden><i></i><span data-credits>0</span>&nbsp;credits</span>
        <div class="lang-pick"><button type="button" class="lang-open" data-lang-open aria-haspopup="true" aria-label="Language">${ICON.globe}<span>${LANG === 'ar' ? 'ع' : 'EN'}</span></button><div class="lang-menu">${langChoices}<div class="cur-sep">Currency</div><div class="cur-grid">${curChoices}</div></div></div>
        <button class="btn btn-sm btn-accent" data-signin><img class="nav-av" data-avatar alt="" hidden><span data-signin-label>Sign in</span></button>
        <button class="burger" aria-label="Menu"><span></span></button>
      </div></div></header>
      <div class="drawer"><div class="dr-in">
        <nav class="dr-main">${navPages(DRAWER).map(([h, t]) => `<a href="${h}" class="${h === here ? 'on' : ''}">${t}</a>`).join('')}</nav>
        <div class="dr-guides">${guides}</div>
        <button class="dr-signin" data-signin><span data-signin-label>Sign in</span></button>
        <div class="dr-lang" role="group" aria-label="Language">${langChoices}</div>
        <div class="dr-cur" role="group" aria-label="Currency">${curChoices}</div>
      </div></div>${noticeHTML()}`;
  }
  function noticeHTML() {
    const text = C.maintenance ? (C.maintenanceText || 'Rise is under maintenance — processing is paused for a few minutes.') : C.announcement;
    return `<div class="site-notice${C.maintenance ? ' warn' : ''}" ${text ? '' : 'hidden'}><div class="wrap"><span>${esc(text || '')}</span></div></div>`;
  }
  function paintNotice() { const n = $('.site-notice'); if (n) n.outerHTML = noticeHTML(); }

  // footer: one glass card in four columns (about, tools, help, contact), credits underneath
  function footer() {
    const col = (title, items) => `<div class="fx-col"><h5>${title}</h5>${items.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</div>`;
    return `<footer class="fx"><div class="wrap">
      <div class="fx-card">
        <div class="fx-col fx-about"><a class="brand" href="index.html">${LOGO}<span>${C.brand}</span></a>
          <p>Video quality for TikTok creators. Prepared on your device, posted the way you made it.</p>
          <a class="btn btn-white fx-cta" href="optimizer.html">Optimize a video</a></div>
        ${col('Tools', [['optimizer.html', 'Optimizer'], ['studio.html', 'Prism Studio'], ['analytics.html', 'Analyzer'], ['shop.html', 'Pricing']])}
        ${col('Help', [['guide.html', 'Upload guide'], ['export-settings.html', 'Export settings'], ['terms.html', 'Terms'], ['privacy.html', 'Privacy'], ['refund.html', 'Refunds']])}
        <div class="fx-col fx-contact"><h5>Contact</h5>
          <p>A stuck upload, a question about a plan, or an export that looks wrong? Write to us.</p>
          ${C.supportEmail ? `<a class="fx-mail" href="mailto:${C.supportEmail}">${C.supportEmail}</a>` : ''}
          ${C.discordInvite ? `<a href="${C.discordInvite}" target="_blank" rel="noopener">Discord</a>` : ''}</div>
      </div>
      <div class="fx-bottom">
        <span>© ${new Date().getFullYear()} ${C.brand} · Not affiliated with TikTok</span>
        <a href="#top">Back to top ↑</a>
      </div>
      <div class="fx-big" aria-hidden="true"><img src="assets/rise-wordmark.png" alt="" width="1992" height="546" loading="lazy"></div>
    </div></footer>`;
  }

  function signinModal() {
    const btn = (k, label) => {
      const live = API ? (C.authProviders || ['google']).includes(k) : !!C.auth[k];
      if (API && !live) return '';
      return `<button class="btn btn-ghost" data-provider="${k}">${ICON[k]}<span>Continue with ${label}</span>${live ? '' : '<span class="soon">DEMO</span>'}</button>`;
    };
    const email = API ? `<form class="mail-in" data-mail><input type="email" required placeholder="you@email.com" autocomplete="email" aria-label="Email"><button class="btn btn-accent" type="submit">Email me a link</button></form>` : '';
    return `<div class="modal" id="signin" role="dialog" aria-modal="true" aria-labelledby="si-t"><div class="box">
      <button class="x" data-close aria-label="Close">✕</button>${LOGO}
      <div data-out><h3 id="si-t">Sign in to ${C.brand}</h3><p>One account, the same weekly credits, whichever you pick.</p>
        <div class="oauth">${btn('google', 'Google')}${btn('discord', 'Discord')}${btn('telegram', 'Telegram')}</div>${email}
        <p class="dim" style="font-size:12px;margin:16px 0 0">By continuing you agree to our <a href="terms.html" style="text-decoration:underline">Terms</a> and <a href="privacy.html" style="text-decoration:underline">Privacy Policy</a>.</p></div>
      <div data-in hidden class="acc">
        <div class="acc-head">
          <button type="button" class="acc-av" data-av-edit aria-label="Change picture"><img data-avatar alt=""><span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></span></button>
          <div class="acc-id">
            <div class="acc-name-row"><h3 data-name>Account</h3><button type="button" class="acc-pen" data-name-edit aria-label="Edit name"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button></div>
            <form class="acc-name-form" data-name-form hidden><input class="input" name="n" maxlength="40" required aria-label="Name"><button class="btn btn-white btn-sm" type="submit">Save</button></form>
            <p data-plan></p>
          </div>
        </div>
        <div class="acc-pick" data-av-pick hidden>
          <small>Pick a picture</small>
          <div class="acc-grid">${Array.from({ length: 12 }, (_, i) => `<button type="button" data-av="px:${i + 1}" aria-label="Picture ${i + 1}"><img src="${presetAvatar(i + 1)}" alt=""></button>`).join('')}</div>
          <div class="acc-pick-row"><label class="btn btn-ghost btn-sm">Upload a photo<input type="file" accept="image/*" hidden data-av-file></label><button type="button" class="btn btn-ghost btn-sm" data-av-reset>Use default</button></div>
        </div>
        <div class="acc-bal">
          <div class="acc-bal-top"><small>Balance</small><span class="acc-badge" data-plan-badge>Free</span></div>
          <div class="acc-num"><b data-m-credits>0</b><span>credits</span></div>
          <div class="acc-meter"><i data-m-meter></i></div>
          <div class="acc-stats"><div><small>Videos</small><b data-m-videos>0</b></div><div><small>Processed</small><b data-m-bytes>0</b></div><div><small>Next refill</small><b data-m-refill>—</b></div></div>
        </div>
        <div class="acc-inv" data-invite hidden>
          <div class="acc-inv-top"><span><b>Invite friends</b><small data-inv-note></small></span><code data-inv-code dir="ltr"></code></div>
          <div class="acc-inv-btns"><button type="button" class="btn btn-white btn-sm" data-inv-copy>Copy invite link</button><button type="button" class="btn btn-ghost btn-sm" data-inv-share>Share</button></div>
          <small class="acc-inv-count" data-inv-count></small>
        </div>
        <a class="btn btn-white btn-block acc-main" href="shop.html">Manage plan & credits</a>
        <a class="btn btn-ghost btn-block" href="partner.html" data-creator-link hidden>Creator report</a>
        <a class="btn btn-ghost btn-block" href="admin.html" data-admin-link hidden>Open dashboard</a>
        <button class="btn btn-ghost btn-block" data-signout>Sign out</button>
        <details class="acc-danger"><summary>Delete account</summary><p>This removes your account, credits and plan for good. It can't be undone.</p><button type="button" class="btn acc-del" data-delete-account>Delete my account</button></details>
      </div>
    </div></div><div class="toast" id="toast"></div>`;
  }

  function toast(msg, ms = 2600) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
  }

  const fmtCredits = (n) => (n === Infinity ? '∞' : Math.max(0, n).toLocaleString('en-US'));
  function paintAccount() {
    const a = Account.get();
    $$('[data-user]').forEach((e) => (e.hidden = !a));
    $$('[data-guest-note]').forEach((e) => (e.hidden = !!a));
    $$('[data-guest]').forEach((e) => e.classList.toggle('hide', !!a && a.plan === 'premium'));
    $$('[data-credits]').forEach((e) => (e.textContent = fmtCredits(Account.credits())));
    $$('[data-signin-label]').forEach((e) => (e.textContent = a ? a.name.split(' ')[0] : 'Sign in'));
    const pic = avatarSrc(a);
    $$('[data-avatar]').forEach((e) => { if (e.getAttribute('src') !== pic) e.src = pic; e.hidden = !a; });
    const m = $('#signin'); if (!m) return;
    $('[data-out]', m).hidden = !!a; $('[data-in]', m).hidden = !a;
    if (a) {
      const plan = a.isAdmin && a.plan !== 'premium' ? 'Admin' : a.plan[0].toUpperCase() + a.plan.slice(1);
      $('[data-name]', m).textContent = a.name;
      $('[data-plan]', m).textContent = a.email || 'Signed in with ' + a.provider;
      $('[data-plan-badge]', m).textContent = plan;
      $('[data-admin-link]', m).hidden = !a.isAdmin;
      const cr = Account.credits(), full = C.weeklyCredits[a.plan] === Infinity ? 0 : C.weeklyCredits[a.plan] || C.weeklyCredits.free;
      $('[data-m-credits]', m).textContent = fmtCredits(cr);
      $('[data-m-meter]', m).style.width = cr === Infinity ? '100%' : Math.min(100, Math.round(cr / Math.max(1, full) * 100)) + '%';
      $('[data-m-videos]', m).textContent = (a.videos || 0).toLocaleString('en-US');
      $('[data-m-bytes]', m).textContent = fmtBytes(a.bytes || 0);
      $('[data-m-refill]', m).textContent = a.plan === 'premium' ? '—' : nextMonday().toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
    }
  }

  function openModal(id) { const m = document.getElementById(id); if (m) { m.classList.add('open'); paintAccount(); if (id === 'signin') paintInvite(); } }
  function closeModals() { $$('.modal.open').forEach((m) => m.classList.remove('open')); }

  function wire() {
    document.addEventListener('click', (e) => {
      const setLang = e.target.closest('[data-set-lang]');
      if (setLang) { if (setLang.dataset.setLang !== LANG) { try { localStorage.setItem(LKEY, setLang.dataset.setLang); } catch {} location.reload(); } else $$('.lang-pick.open').forEach((n) => n.classList.remove('open')); return; }
      const setCur = e.target.closest('[data-set-cur]');
      if (setCur) { try { localStorage.setItem(CURKEY, setCur.dataset.setCur); } catch {} location.reload(); return; }
      if (e.target.closest('[data-lang-open]')) { e.target.closest('.lang-pick').classList.toggle('open'); return; }
      if (!e.target.closest('.lang-pick')) $$('.lang-pick.open').forEach((n) => n.classList.remove('open'));
      if (e.target.closest('[data-lang]')) { try { localStorage.setItem(LKEY, LANG === 'ar' ? 'en' : 'ar'); } catch {} location.reload(); return; }
      const t = e.target.closest('[data-signin],[data-close],[data-provider],[data-signout],.burger,.nav-more>button,[data-open]');
      if (e.target.classList.contains('drawer') || (e.target.closest('.drawer a'))) { $('.drawer').classList.remove('open'); $('.burger').classList.remove('x'); root.classList.remove('menu-open'); }
      if (!t) { $$('.nav-more.open').forEach((n) => n.classList.remove('open')); if (e.target.classList.contains('modal')) closeModals(); return; }
      if (t.matches('[data-signin]') && $('.drawer.open')) { $('.drawer').classList.remove('open'); $('.burger').classList.remove('x'); root.classList.remove('menu-open'); }
      if (t.matches('[data-signin]')) openModal('signin');
      else if (t.matches('[data-open]')) openModal(t.dataset.open);
      else if (t.matches('[data-close]')) closeModals();
      else if (t.matches('[data-signout]')) { Promise.resolve(Account.signOut()).then(() => { closeModals(); toast('Signed out'); }); }
      else if (t.matches('[data-provider]')) {
        const p = t.dataset.provider;
        if (API) { Account.signIn(p); return; }
        if (C.auth[p]) { location.href = C.auth[p] + (C.auth[p].includes('?') ? '&' : '?') + 'next=' + encodeURIComponent(location.pathname); return; }
        Account.signIn('Creator', p[0].toUpperCase() + p.slice(1)); closeModals(); toast(`Signed in — ${C.weeklyCredits.free} credits added for this week`);
      }
      else if (t.matches('.burger')) { const open = $('.drawer').classList.toggle('open'); t.classList.toggle('x', open); root.classList.toggle('menu-open', open); }
      else if (t.matches('.nav-more>button')) t.parentElement.classList.toggle('open');
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModals(); const d = $('.drawer.open'); if (d) { d.classList.remove('open'); $('.burger').classList.remove('x'); root.classList.remove('menu-open'); } $$('.lang-pick.open').forEach((n) => n.classList.remove('open')); } });
    window.addEventListener('resize', () => { if (innerWidth > 980) { const d = $('.drawer.open'); if (d) { d.classList.remove('open'); $('.burger').classList.remove('x'); root.classList.remove('menu-open'); } } });
    document.addEventListener('submit', async (e) => {
      if (!e.target.matches('[data-mail]')) return;
      e.preventDefault();
      const f = e.target, b = $('button', f), mail = $('input', f).value.trim();
      b.disabled = true;
      try { await API.signInEmail(mail); toast('Check your inbox — we sent you a sign-in link.', 5000); closeModals(); }
      catch (err) { toast(err.message || 'Could not send the link', 4000); }
      finally { b.disabled = false; }
    });
    // account window: picture, name, delete
    document.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-av-edit],[data-av],[data-av-reset],[data-name-edit],[data-delete-account],[data-inv-copy],[data-inv-share]'); if (!t) return;
      const m = $('#signin');
      if (t.matches('[data-inv-copy],[data-inv-share]')) {
        const link = $('[data-invite]', m).dataset.link; if (!link) return;
        if (t.matches('[data-inv-share]') && navigator.share) { navigator.share({ title: C.brand, text: 'Upload to TikTok in full quality with Rise', url: link }).catch(() => {}); return; }
        try { await navigator.clipboard.writeText(link); toast('Invite link copied'); } catch { prompt('Copy your invite link', link); }
        return;
      }
      if (t.matches('[data-av-edit]')) { $('[data-av-pick]', m).hidden = !$('[data-av-pick]', m).hidden; return; }
      if (t.matches('[data-name-edit]')) { const f = $('[data-name-form]', m); f.hidden = !f.hidden; if (!f.hidden) { f.n.value = (Account.get() || {}).name || ''; f.n.focus(); } return; }
      try {
        if (t.matches('[data-av]')) { await Account.updateProfile({ avatar: t.dataset.av }); $('[data-av-pick]', m).hidden = true; toast('Picture updated'); }
        else if (t.matches('[data-av-reset]')) { await Account.updateProfile({ clear: true }); $('[data-av-pick]', m).hidden = true; toast('Picture reset'); }
        else if (t.matches('[data-delete-account]')) {
          // two taps: the first one asks, the second one deletes
          if (!t.dataset.armed) { t.dataset.armed = '1'; t.textContent = 'Tap again to delete for good'; setTimeout(() => { delete t.dataset.armed; t.textContent = 'Delete my account'; }, 5000); return; }
          t.disabled = true; await Account.deleteAccount(); closeModals(); toast('Your account was deleted', 4000);
        }
      } catch (err) { t.disabled = false; toast(err.message || 'That didn’t work — please try again.', 4000); }
    });
    document.addEventListener('change', async (e) => {
      if (!e.target.matches('[data-av-file]') || !e.target.files[0]) return;
      try { await Account.updateProfile({ avatar: await shrinkPhoto(e.target.files[0]) }); $('[data-av-pick]').hidden = true; toast('Picture updated'); }
      catch { toast('That picture couldn’t be used — try another.', 4000); }
      e.target.value = '';
    });
    document.addEventListener('submit', async (e) => {
      if (!e.target.matches('[data-name-form]')) return;
      e.preventDefault();
      const n = e.target.n.value.trim(); if (!n) return;
      try { await Account.updateProfile({ name: n }); e.target.hidden = true; toast('Name updated'); }
      catch (err) { toast(err.message || 'Couldn’t save the name.', 4000); }
    });
    window.addEventListener('storage', (e) => { if (e.key === KEY) emit(); });
    const nav = $('.nav'), onScroll = () => { if (nav) nav.classList.toggle('scrolled', scrollY > 12); };
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }

  // every section is on screen from the first frame (no scroll-in)
  function reveal() { $$('.reveal').forEach((e) => e.classList.add('in')); }

  /* ── plans (rendered on home + shop) ─────────────────────────────────── */
  /* quality picker: resolution → frame rate → what one video costs and how far each plan goes */
  const RES = [['720p', 2], ['1080p', 3], ['1440p', 5], ['4K', 8]];
  const FPS = [['30', 1], ['60', 3], ['120', 8]];
  function pickerHTML() {
    const seg = (name, list, on) => `<div class="qp-seg" data-q="${name}" role="radiogroup">${list.map(([t, v]) => `<button type="button" data-v="${v}" class="${t === on ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    // an equation: resolution + frame rate = what one video costs (the tickets below say how far each plan goes)
    return `<div class="pz-calc">
      <div class="pz-res">${seg('r', RES, '1080p')}</div>
      <span class="pz-op" aria-hidden="true">+</span>
      <div class="pz-fps">${seg('f', FPS, '60')}</div>
      <span class="pz-op" aria-hidden="true">=</span>
      <div class="pz-out"><b class="pz-dots" data-qp="cost">6</b><span>credits per video</span></div>
    </div>`;
  }

  /* plans: one box — pick a plan, then continue straight to payment */
  const PLANS = {
    free: { title: 'Free — start without paying', price: '$0', per: '', go: null, cta: 'Start free',
      fine: `${C.weeklyCredits.free} credits land every Monday. No card needed.`,
      perks: [`${C.weeklyCredits.free} credits every Monday`, 'Automatic weekly refill', 'Buy extra credits any time', 'Up to 4K · 120 fps · 1 GB'] },
    plus: { title: 'Plus — more every week', price: money(C.prices.plus), per: '/mo', go: 'shop.html?tab=plus', cta: 'Continue to payment',
      fine: API ? `${money(C.prices.plus)} for 30 days · no automatic renewal` : `Billed ${money(C.prices.plus)} a month · cancel anytime`,
      perks: [`${C.weeklyCredits.plus} credits every Monday`, 'Automatic weekly refill', 'Everything in Free', 'Up to 4K · 120 fps · 1 GB'] },
    premium: { title: 'Premium — every video, unlimited', price: money(C.prices.premium), per: '/mo', go: 'shop.html?tab=premium', cta: API ? 'Continue to payment' : 'Start 3-day free trial',
      fine: API ? `${money(C.prices.premium)} for 30 days · no automatic renewal` : `3 days free, then ${money(C.prices.premium)} a month · cancel anytime`,
      perks: ['Unlimited processing', 'Never charged per video', 'No weekly wait', 'Everything in Plus'] }
  };
  // plans as passes: a ticket each — the price, how many videos a week it covers at the chosen quality, a perforation,
  // and a stub with two perks and the button
  function plansHTML() {
    const pass = (k, name, count, line, perks, tag) => {
      const P = PLANS[k];
      return `<article class="pz${k === 'premium' ? ' hot' : ''}" data-plan="${k}">
        <div class="pz-nm"><span translate="no">${name}</span>${tag ? `<em>${tag}</em>` : ''}</div>
        <div class="pz-pr">${(() => { const mp = moneyParts(k === 'free' ? 0 : C.prices[k]); return `<b class="pz-dots">${k === 'free' && !mp.sym ? '$0' : mp.num}</b>${mp.sym ? `<small class="pz-cur">${mp.sym}</small>` : ''}`; })()}${P.per ? `<small>${P.per}</small>` : ''}</div>
        <p class="pz-vids"><span><b class="pz-dots" data-qp="${k}">${count}</b> <span>${k === 'premium' ? 'Unlimited videos' : 'videos a week'}</span></span><span>${line}</span></p>
        <div class="pz-perf" aria-hidden="true"></div>
        <div class="pz-stub"><ul>${perks.map((x) => `<li>${x}</li>`).join('')}</ul>
          <a class="btn pz-go ${k === 'free' ? 'btn-ghost' : 'btn-white'}" href="${P.go || '#'}"${P.go ? '' : ' data-signin'}>${k === 'free' ? 'Start free' : 'Subscribe'}</a></div>
      </article>`;
    };
    return `${pickerHTML()}
    <div class="pz-row" id="premium">
      ${pass('free', 'FREE', 5, `${C.weeklyCredits.free} credits every Monday`, ['Automatic weekly refill', 'No card needed'])}
      ${pass('plus', 'PLUS', 16, `${C.weeklyCredits.plus} credits every Monday`, ['Everything in Free', 'Buy extra credits any time'])}
      ${pass('premium', 'PREMIUM', '∞', 'Never charged per video', ['No weekly wait', 'Everything in Plus'], '<span>Most popular</span>')}
    </div>
    <p class="small-print pz-fine">${esc(PLANS.premium.fine)}</p>
    <p class="small-print">Prefer no subscription? <a href="shop.html">Buy credits once</a> — 10 per ${money(1)}, and they never expire.</p>`;
  }
  function wirePlans(root) {
    const qp = $(".pz-calc", root);
    if (qp) {
      const calc = () => {
        const cost = +$('[data-q=r] .on', qp).dataset.v + +$('[data-q=f] .on', qp).dataset.v;
        $('[data-qp=cost]', qp).textContent = cost;
        $$('[data-qp=free]', root).forEach((e) => { e.textContent = Math.floor(C.weeklyCredits.free / cost); });
        $$('[data-qp=plus]', root).forEach((e) => { e.textContent = Math.floor(C.weeklyCredits.plus / cost); });
      };
      qp.addEventListener('click', (e) => { const b = e.target.closest('.qp-seg button'); if (!b) return; $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b)); calc(); });
      calc();
    }
  }

  /* ── live data: backend if configured, otherwise this device ─────────── */
  const fmtBytes = (b) => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return (i ? b.toFixed(b < 10 ? 2 : 1) : b) + ' ' + u[i]; };
  const ago = (ts) => { const s = (Date.now() - ts) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; };
  async function liveData() {
    if (C.statsEndpoint) {
      try { const r = await fetch(C.statsEndpoint, { headers: { Accept: 'application/json' }, cache: 'no-store' }); if (r.ok) return Object.assign({ source: 'server' }, await r.json()); } catch {}
    }
    const a = Account.get();
    const rec = await Recent.list();
    return { source: 'device', videos: (a && a.videos) || rec.length, bytes: (a && a.bytes) || rec.reduce((s, r) => s + r.size, 0), members: a ? 1 : 0, activity: rec.map((r) => ({ name: a ? a.name : 'You', ts: r.ts, file: r.name })) };
  }

  /* ── installable app: service worker (https or localhost only) + a one-time iPhone hint ── */
  function installApp() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const iosSafari = /iP(hone|ad|od)/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
    let seen = false; try { seen = localStorage.getItem('raise.installHint') === '1'; } catch {}
    if (standalone) document.documentElement.classList.add('standalone');
    if (!iosSafari || standalone || seen) return;
    const share = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M6 11H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1"/></svg>';
    document.body.insertAdjacentHTML('beforeend', `<div class="ios-hint" role="dialog" aria-label="Install Rise">
      <img src="assets/apple-touch-icon.png" alt="" width="48" height="48">
      <div><b>Get the Rise app</b><span>Tap ${share} Share, then “Add to Home Screen”.</span></div>
      <button type="button" aria-label="Close">✕</button></div>`);
    const hint = $('.ios-hint');
    setTimeout(() => hint.classList.add('on'), 2500);
    hint.querySelector('button').addEventListener('click', () => { hint.classList.remove('on'); try { localStorage.setItem('raise.installHint', '1'); } catch {} });
  }

  /* ── problem reports: technical details only (device, browser, file format, the error) ── */
  let reports = 0;
  function report(kind, message, detail) {
    if (!API || reports++ > 12) return;
    const env = { lang: LANG, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, app: !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches),
      webcodecs: typeof VideoEncoder === 'function', offscreen: typeof OffscreenCanvas === 'function', share: !!navigator.canShare, build: C.appBuild || '' };
    API.rpc('log_client', { p_kind: kind, p_message: String(message || '').slice(0, 1000), p_page: location.pathname + location.search, p_ua: navigator.userAgent, p_detail: Object.assign(env, detail || {}) }).catch(() => {});
  }
  window.addEventListener('error', (e) => { if (e.message && e.message !== 'Script error.') report('js', e.message, { src: (e.filename || '').split('/').pop(), line: e.lineno, col: e.colno }); });
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; report('promise', r && (r.message || String(r)), { stack: r && r.stack ? String(r.stack).slice(0, 600) : '' }); });

  /* iPhone: Photos hands websites a shrunk copy of a video (WebKit converts it to H.264, often 30fps), so the
     original has to come from Files. Pages with [data-ios-guide] get these steps on iPhone/iPad. */
  const STEP_IC = [
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m9 13 2 2 4-4"/></svg>',
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
  ];
  function iosGuideHTML() {
    const steps = [
      ['In Photos, open the video and tap <b>Share</b>, then <b>Save to Files</b>.', 'Share → Save to Files'],
      ['Choose <b>On My iPhone</b> and tap <b>Save</b>.', 'On My iPhone → Save'],
      ['Back in Rise, tap <b>Select video</b> → <b>Choose File</b> → <b>Recents</b>, and pick it.', 'Choose File → Recents']
    ];
    return `<details class="ios-guide" id="ios-guide"><summary><span class="ig-ic">!</span><span><b>iPhone: get the full-quality video</b><small>Videos picked from Photos arrive shrunk — 3 quick steps fix it</small></span></summary>
      <p class="ig-why">When you pick a video from Photos, the iPhone converts it first (4K 120fps can arrive as 30fps, at lower quality). Picking the same video from Files keeps the original exactly as you filmed it.</p>
      <ol class="ig-steps">${steps.map(([t, k], i) => `<li><span class="ig-n">${STEP_IC[i]}<i>${i + 1}</i></span><span><span>${t}</span><small dir="ltr">${k}</small></span></li>`).join('')}</ol>
      <p class="ig-note">Only needed once per video. Rise tells you if a video was shrunk.</p></details>`;
  }
  function paintIosGuide() { if (IOS) $$('[data-ios-guide]').forEach((e) => { e.innerHTML = iosGuideHTML(); }); }
  function showIosGuide() {
    const g = $('#ios-guide'); if (!g) { $$('[data-ios-guide]').forEach((e) => { e.innerHTML = iosGuideHTML(); }); }
    const el = $('#ios-guide'); if (!el) return; el.open = true; el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  window.Raise = { money, moneyParts, CURRENCY, report, IOS, ANDROID, PHONE, shareableFile, shareVideo, downloadVideo, saveVideo, showIosGuide, tiktokVisible, BASE, applyTexts, API, C, LANG, LOCALE, $, $$, esc, Account, Recent, toast, openModal, closeModals, plansHTML, liveData, fmtBytes, ago, fmtCredits, nextMonday, onAccount: (f) => listeners.push(f), ICON, LOGO };

  // Chrome is written synchronously where this script sits (top of <body>) — no layout shift.
  // the dunes: one still picture at the top of every page, scrolling with it (dune.css)
  // on the home page the dunes move: the clip fills the first screen under a still top edge, so Safari's bar stays one colour
  // the moving dunes are decoration: phones, data-saver, slow links and reduced-motion keep the still
  // picture (the .dune background) and never download the clip; on bigger screens it loads after the page
  const CONN = navigator.connection || {};
  const MOVING = document.body.classList.contains('landing')
    && !matchMedia('(prefers-reduced-motion: reduce)').matches
    && !CONN.saveData && !/^(slow-)?2g$/.test(CONN.effectiveType || '')
    && Math.min(screen.width, screen.height) > 820;
  document.body.insertAdjacentHTML('afterbegin', `<div class="dune" aria-hidden="true"><i class="dune-foot"></i>${MOVING ? '<video class="dune-move" muted loop playsinline disablepictureinpicture preload="none" poster="assets/media/dune-orig.jpg"></video>' : ''}</div>`);
  if (MOVING) {
    const startDunes = () => {
      const v = document.querySelector('.dune-move'); if (!v || v.src) return;
      v.src = 'assets/media/dune-o-1080.mp4';
      v.play()?.catch(() => {}); // if autoplay is refused the poster/still stays, nothing breaks
    };
    if (document.readyState === 'complete') (window.requestIdleCallback || setTimeout)(startDunes, 1200);
    else addEventListener('load', () => (window.requestIdleCallback || setTimeout)(startDunes, 1200), { once: true });
  }
  document.currentScript.insertAdjacentHTML('afterend', header());
  document.addEventListener('DOMContentLoaded', () => {
    document.body.insertAdjacentHTML('beforeend', footer() + signinModal());
    paintIosGuide();
    $$('[data-plans]').forEach((e) => { e.innerHTML = plansHTML(); wirePlans(e); });
    installApp();
    wire(); paintAccount(); reveal();
    applyTexts(); watchTexts();
    if (API) connect();
  });

  // "Push an update" in the dashboard: drop the offline copies once and reload with the newest files
  async function freshBuild() {
    let seen = null; try { seen = localStorage.getItem('rise.build'); } catch {}
    if (!C.appBuild || seen === C.appBuild) return;
    try { localStorage.setItem('rise.build', C.appBuild); } catch {}
    if (seen === null) return; // first visit: already fresh
    try { if (window.caches) for (const k of await caches.keys()) await caches.delete(k); } catch {}
    try { const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r) await r.update(); } catch {}
    location.reload();
  }
  /* ── texts changed from the dashboard: every on-page string that matches is swapped ── */
  function textMap() { return (C.texts && C.texts[LANG]) || {}; }
  function swap(node, map) {
    const raw = node.nodeValue, key = raw.trim();
    if (!key || !(key in map) || map[key] === key) return;
    BASE.set(node, BASE.get(node) || key);
    node.nodeValue = raw.replace(key, map[key]);
  }
  function applyTexts(root = document.body) {
    const map = textMap(); if (!Object.keys(map).length || !root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement.closest('script,style,textarea,[data-noedit]')) swap(n, map);
  }
  function watchTexts() {
    new MutationObserver((ms) => {
      if (!Object.keys(textMap()).length) return;
      for (const m of ms) {
        if (m.type === 'characterData') swap(m.target, textMap());
        else m.addedNodes.forEach((n) => (n.nodeType === 3 ? swap(n, textMap()) : n.nodeType === 1 && applyTexts(n)));
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }
  // admins open any page with ?edit to change its texts in place (assets/site-editor.js)
  function maybeEdit() {
    if (!/[?&]edit\b/.test(location.search)) return;
    const a = Account.get();
    if (!a || !a.isAdmin) { toast('Sign in with an admin account to edit texts.', 4000); return; }
    const s = document.createElement('script'); s.src = 'assets/site-editor.js'; document.body.appendChild(s);
  }

  async function connect() {
    const err = API.takeFlag('rise.authError'); if (err) toast(err, 5000);
    const fresh = API.signedIn() && API.takeFlag('rise.justSignedIn');
    const [cfg] = await Promise.all([API.publicConfig().catch(() => null), Account.sync()]);
    if (cfg) { try { localStorage.setItem(PUBKEY, JSON.stringify(cfg)); } catch {} applyRemote(cfg); paintNotice(); applyTexts(); freshBuild(); }
    // the switch or the admin flag changed since the menu was drawn: rebuild the menu and tell the page
    if (tiktokVisible() !== navTiktok) { navTiktok = tiktokVisible(); repaintNav(); emit(); }
    maybeEdit();
    const a = Account.get();
    if (fresh && a) toast(`Welcome, ${a.name.split(' ')[0]} — ${fmtCredits(Account.credits())} credits ready`, 3500);
    if (a && a.banned) toast('This account is suspended. Contact support.', 6000);
    if (a) claimRef();
  }

  /* ── referrals: ?ref=CODE on any page is kept until the visitor has an account, then attached once ── */
  const RKEY = 'rise.ref';
  (function catchRef() {
    const code = new URLSearchParams(location.search).get('ref');
    if (!code || !/^[A-Za-z0-9_-]{3,24}$/.test(code)) return;
    try { localStorage.setItem(RKEY, JSON.stringify({ code, at: Date.now() })); } catch {}
    if (API) API.rpc('track_ref', { p_code: code }).catch(() => {});
    const u = new URL(location.href); u.searchParams.delete('ref'); history.replaceState(null, '', u.pathname + u.search + u.hash);
  })();
  async function claimRef() {
    let r = null; try { r = JSON.parse(localStorage.getItem(RKEY)); } catch {}
    if (!r || !r.code || Date.now() - r.at > 30 * 864e5) return;
    try {
      const res = await API.rpc('claim_ref', { p_code: r.code });
      try { localStorage.removeItem(RKEY); } catch {}
      if (res && res.ok && res.kind === 'invite') { if (res.me) Account.save(res.me); toast(`Invite accepted — ${res.bonus} bonus credits added`, 4500); }
    } catch { /* the server doesn't know referrals yet: keep the code for later */ }
  }
  // the invite card in the account window: the code, a share link and what it earned so far
  async function paintInvite() {
    const box = $('#signin [data-invite]'); if (!box || !API || !Account.get()) return;
    try {
      const r = await API.rpc('my_referral'); if (!r || !r.code) return;
      const link = `${location.origin}/?ref=${r.code}`;
      box.hidden = false;
      $('[data-inv-code]', box).textContent = r.code;
      $('[data-inv-note]', box).textContent = `${r.reward} credits for you, ${r.bonus} for them`;
      $('[data-inv-count]', box).textContent = `${r.invited} joined · ${r.earned} credits earned`;
      box.dataset.link = link;
      $('#signin [data-creator-link]').hidden = !r.creator;
    } catch { box.hidden = true; }
  }
})();
