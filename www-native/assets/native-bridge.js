/* Rise native bridge: hidden WKWebView running engine.js + backend.js for the
   SwiftUI Liquid Glass interface. Native sends commands via RiseNative.* and
   receives events through the `rise` script message handler. */
(function () {
  'use strict';
  const C = window.RAISE_CONFIG || {};
  const API = window.RiseAPI || null;
  const E = window.RaiseEngine;
  const post = (type, data) => {
    try { window.webkit.messageHandlers.rise.postMessage(Object.assign({ type }, data || {})); } catch {}
  };
  const PKEY = 'rise.profile.v1';
  const cache = {
    get() { try { return JSON.parse(localStorage.getItem(PKEY)); } catch { return null; } },
    set(p) { try { p ? localStorage.setItem(PKEY, JSON.stringify(p)) : localStorage.removeItem(PKEY); } catch {} }
  };
  const toAcct = (p) => p && {
    name: p.name || (p.email || '').split('@')[0] || 'Creator', email: p.email || '',
    plan: p.plan || 'free', weekly: p.weekly || 0, bonus: p.bonus || 0,
    videos: p.videos || 0, bytes: +p.bytes || 0, isAdmin: !!p.is_admin, banned: !!p.banned
  };
  function accountState() {
    const a = API && API.signedIn() ? cache.get() : null;
    if (!a) return { signedIn: false };
    return { signedIn: true, name: a.name, email: a.email, plan: a.plan,
      credits: a.plan === 'premium' || a.isAdmin ? -1 : (a.weekly || 0) + (a.bonus || 0),
      videos: a.videos || 0, bytes: a.bytes || 0, isAdmin: !!a.isAdmin };
  }
  async function syncAccount() {
    if (syncing) return; syncing = true;
    try { await syncAccountInner(); } finally { syncing = false; }
  }
  async function syncAccountInner() {
    post('account', accountState());  // cached state immediately, never hang UI
    if (API && API.signedIn()) {
      try {
        const p = await Promise.race([
          API.rpc('me'),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))
        ]);
        if (p) cache.set(toAcct(p));
      } catch {}
      post('account', accountState());
    }
  }

  let file = null, info = null, running = false, syncing = false;
  const fmtInfo = (i) => ({
    width: i.width || 0, height: i.height || 0, fps: i.fps || 0,
    duration: i.duration || 0, codec: i.videoCodec || '', audio: i.audio ? (i.audioCodec || '') : '',
    bitrate: i.bitrate || 0, frames: (i.video && i.video.samples) || 0,
    size: i.size || 0, cost: E.cost(i), fragmented: !!i.fragmented, already: !!i.patch
  });

  async function analyse(name) {
    try {
      // fetch() does not reliably support WKURLSchemeHandler schemes in
      // WKWebView; XMLHttpRequest does.
      const blob = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', 'risefile://input');
        xhr.responseType = 'blob';
        xhr.onload = () => (xhr.status === 200 || xhr.response) ? resolve(xhr.response) : reject(new Error('تعذّر قراءة المقطع'));
        xhr.onerror = () => reject(new Error('تعذّر قراءة المقطع من الجهاز'));
        xhr.send();
      });
      file = new File([blob], name || 'video.mp4', { type: 'video/mp4' });
      info = await E.analyse(file);
      post('analysed', fmtInfo(info));
    } catch (e) { post('error', { message: e.message || 'تعذّر قراءة المقطع' }); }
  }

  async function process(method, use1080) {
    if (running) return;
    if (!file || !info) return post('error', { message: 'اختر مقطعًا أولًا' });
    running = true;
    try { await processInner(method, use1080); } finally { running = false; }
  }
  async function processInner(method, use1080) {
    const a = accountState();
    if (!a.signedIn) return post('needSignIn', {});
    if (C.maintenance) return post('error', { message: C.maintenanceText || 'المعالجة متوقفة للصيانة، جرّب بعد قليل' });
    const cost = E.cost(info);
    let job;
    try {
      const r = await API.rpc('spend_credits', { p_cost: cost, p_bytes: file.size, p_method: method });
      if (!r.ok) { syncAccount(); return post('error', { message: 'نقاطك ما تكفي لهالمقطع — تتجدد الاثنين' }); }
      cache.set(toAcct(r)); job = r.job; post('account', accountState());
    } catch (e) { return post('error', { message: e.message || 'تعذّر الاتصال بالخادم' }); }
    const step = (s, p) => post('progress', { step: s, pct: p });
    try {
      let src = file;
      if (use1080) {
        if (!window.RiseConvert || !RiseConvert.supported()) throw new Error('هالجهاز ما يقدر يحوّل لـ1080 — طفّ خيار التحويل');
        const c = await RiseConvert.convert(file, { maxShort: 1080 }, (t, p) => step(t, Math.round(p * 0.5)));
        src = new File([c.blob], file.name, { type: 'video/mp4' });
      }
      const r = await E.patch(src, { method }, use1080 ? (t, p) => step(t, 50 + Math.round(p * 0.5)) : step);
      const buf = new Uint8Array(await r.blob.arrayBuffer());
      const CH = 768 * 1024, total = Math.ceil(buf.length / CH);
      for (let i = 0; i < total; i++) {
        let bin = ''; const part = buf.subarray(i * CH, (i + 1) * CH);
        for (let j = 0; j < part.length; j += 32768) bin += String.fromCharCode.apply(null, part.subarray(j, j + 32768));
        post('chunk', { i, total, data: btoa(bin) });
        if (i % 8 === 7) await new Promise(r => setTimeout(r, 0)); // let WebKit breathe
      }
      post('done', {
        size: r.blob.size, methodUsed: r.methodUsed || method, fallback: r.fallback || '',
        defragmented: !!r.defragmented, afterFps: r.after.fps || 0, afterDuration: r.after.duration || 0,
        smoothDiv: r.smoothDiv || 0
      });
      syncAccount();
    } catch (e) {
      if (job) API.rpc('refund_job', { p_job: job }).then((p) => { cache.set(toAcct(p)); post('account', accountState()); }).catch(() => {});
      post('error', { message: (e.message || 'صار خطأ') + ' — رجّعنا نقاطك' });
    }
  }

  /* App Store guideline 5.1.1(v): account deletion must be available inside the
     app. The backend RPC `delete_my_account` already exists (the website uses it
     in app.js). The SwiftUI account tab must expose a destructive "حذف الحساب"
     button with a confirmation step that calls RiseNative.deleteAccount();
     success arrives as an `accountDeleted` event plus a signed-out `account`. */
  async function deleteAccount() {
    if (!API || !API.signedIn()) return post('error', { scope: 'account', message: 'سجّل دخولك أولًا عشان تحذف حسابك' });
    try {
      await API.rpc('delete_my_account');
      await API.signOut();
      cache.set(null);
      post('account', accountState());
      post('accountDeleted', {});
    } catch (e) {
      post('error', { scope: 'account', message: e.message || 'تعذّر حذف الحساب، جرّب مرة ثانية أو تواصل مع الدعم' });
    }
  }

  window.RiseNative = {
    analyse, process, account: syncAccount, deleteAccount,
    signInGoogle: () => {
      if (!API) return post('authMsg', { message: 'تعذّر الاتصال بالخادم، جرّب بعد قليل' });
      // Open OAuth in Safari: navigating the hidden bridge webview would
      // strand the user on an invisible Google page. Supabase redirects
      // back to risehd://auth, which the app handles.
      const url = C.supabaseUrl.replace(/\/$/, '') +
        '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent('risehd://auth');
      post('authURL', { url });
    },
    signInEmail: async (email) => {
      if (!API) return post('authMsg', { message: 'تعذّر الاتصال بالخادم، جرّب بعد قليل' });
      try { await API.signInEmail(email, 'risehd://auth');
        post('authMsg', { message: 'أرسلنا رابط الدخول لبريدك — افتحه من نفس الجهاز.' }); }
      catch (e) { post('authMsg', { message: e.message || 'تعذّر الإرسال' }); }
    },
    legal: {
      privacy: 'https://risehd.pages.dev/privacy',
      terms: 'https://risehd.pages.dev/terms',
      support: 'https://risehd.pages.dev/guide'
    },
    signOut: async () => {
      try { if (API) await API.signOut(); } catch {}
      cache.set(null); post('account', accountState());
    }
  };

  if (/[?&]auth=1/.test(location.search)) document.body.classList.add('auth');
  const g = document.getElementById('g'), em = document.getElementById('e'), msg = document.getElementById('msg');
  const authErr = sessionStorage.getItem('rise.authError');
  if (authErr && msg) { msg.textContent = authErr; sessionStorage.removeItem('rise.authError'); }
  if (g) g.onclick = () => {
    if (!API) { msg.textContent = 'تعذّر الاتصال بالخادم، جرّب بعد قليل'; return; }
    g.disabled = true; g.textContent = 'جاري التحويل إلى Google…';
    API.signInWith('google', 'risehd://auth');
  };
  if (em) em.onclick = async () => {
    const v = document.getElementById('email').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { msg.textContent = 'اكتب بريدًا صحيحًا أولًا'; return; }
    if (!API) { msg.textContent = 'تعذّر الاتصال بالخادم، جرّب بعد قليل'; return; }
    em.disabled = true; em.textContent = 'جاري الإرسال…';
    try { await API.signInEmail(v, 'risehd://auth'); msg.textContent = 'أرسلنا رابط الدخول لبريدك — افتحه من نفس الجهاز.'; }
    catch (e) { msg.textContent = e.message || 'تعذّر الإرسال'; }
    finally { em.disabled = false; em.textContent = 'أرسل لي رابط الدخول'; }
  };
  syncAccount().then(() => post('ready', {}));
})();
