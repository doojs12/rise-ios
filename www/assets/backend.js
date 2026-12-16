/* Rise — server connection (Supabase), written against its REST API directly so the site loads no SDK.
   Sign-in uses Supabase's hosted OAuth / email-link pages; the session is kept in localStorage and
   refreshed before it expires. When config.js has no supabaseUrl this file does nothing and the site
   runs in its on-device demo mode. */
(function () {
  'use strict';
  const C = window.RAISE_CONFIG || {};
  if (!C.supabaseUrl || !C.supabaseAnonKey) return;
  const URL_ = C.supabaseUrl.replace(/\/$/, ''), KEY = C.supabaseAnonKey, SKEY = 'rise.session.v1';
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(SKEY)); } catch { return null; } },
    set(s) { try { s ? localStorage.setItem(SKEY, JSON.stringify(s)) : localStorage.removeItem(SKEY); } catch {} }
  };
  const keep = (j) => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at ? +j.expires_at : Math.floor(Date.now() / 1000) + (+j.expires_in || 3600) });

  // returning from Google / Discord / an email link: the tokens arrive in the URL hash
  (function takeHash() {
    if (!/access_token=/.test(location.hash)) {
      const err = /error_description=([^&]+)/.exec(location.hash);
      if (err) { sessionStorage.setItem('rise.authError', decodeURIComponent(err[1].replace(/\+/g, ' '))); history.replaceState(null, '', location.pathname + location.search); }
      return;
    }
    const p = new URLSearchParams(location.hash.slice(1));
    store.set(keep(Object.fromEntries(p)));
    sessionStorage.setItem('rise.justSignedIn', '1');
    history.replaceState(null, '', location.pathname + location.search);
  })();

  let refreshing = null;
  async function token() {
    const s = store.get(); if (!s) return null;
    if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
    if (!refreshing) refreshing = (async () => {
      try {
        const r = await fetch(`${URL_}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
        if (!r.ok) { if (r.status >= 400 && r.status < 500) store.set(null); return null; }
        const n = keep(await r.json()); store.set(n); return n.access_token;
      } catch { return s.access_token; } finally { setTimeout(() => (refreshing = null), 0); }
    })();
    return refreshing;
  }

  class ApiError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }
  async function call(path, { method = 'POST', body, auth = true, timeout = 15000 } = {}) {
    const headers = { apikey: KEY, 'Content-Type': 'application/json' };
    const t = auth && (await token()); headers.Authorization = 'Bearer ' + (t || KEY);
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(URL_ + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, cache: 'no-store' });
      const text = await r.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      if (!r.ok) throw new ApiError((data && (data.message || data.msg || data.error_description || data.error)) || 'Server error ' + r.status, r.status, data && data.code);
      return data;
    } catch (e) {
      if (e.name === 'AbortError') throw new ApiError('The server took too long to answer', 0, 'timeout');
      if (e instanceof ApiError) throw e;
      throw new ApiError('Could not reach the server', 0, 'offline');
    } finally { clearTimeout(timer); }
  }

  const here = () => location.origin + location.pathname;
  window.RiseAPI = {
    url: URL_,
    signedIn: () => !!store.get(),
    rpc: (fn, args) => call('/rest/v1/rpc/' + fn, { body: args || {} }),
    fn: (name, body) => call('/functions/v1/' + name, { body: body || {}, timeout: 30000 }),
    publicConfig: () => call('/rest/v1/rpc/public_config', { body: {}, auth: false, timeout: 6000 }),
    signInWith(provider, next) {
      location.href = `${URL_}/auth/v1/authorize?provider=${encodeURIComponent(provider)}&redirect_to=${encodeURIComponent(next || here())}`;
    },
    signInEmail: (email, next) => call('/auth/v1/otp?redirect_to=' + encodeURIComponent(next || here()), { body: { email, create_user: true }, auth: false }),
    async signOut() { const t = await token(); store.set(null); if (t) fetch(`${URL_}/auth/v1/logout`, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + t } }).catch(() => {}); },
    token,
    takeFlag(k) { const v = sessionStorage.getItem(k); sessionStorage.removeItem(k); return v; },
    ApiError
  };
})();
