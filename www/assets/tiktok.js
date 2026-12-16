/* Rise — Post to TikTok, laid out like TikTok Studio's upload page.
   Login Kit + Content Posting API (Direct Post). A picked file is
   optimized right here with the native Prism patch, then posted. The page follows TikTok's posting
   rules: the creator's name and avatar are shown, privacy has no default, interactions start off
   (and stay off when the creator disabled them), commercial content must be disclosed, and nothing
   is posted until the person presses Post. */
(function () {
  'use strict';
  const { $, esc, C, Account, Recent, toast, fmtBytes, ago, report } = window.Raise;
  const API = window.RiseAPI;
  const E = () => window.RaiseEngine;
  const KEY = (window.RAISE_CONFIG || {}).supabaseAnonKey;
  const AUDITED = false; // until TikTok approves the app, Direct Post only works for private accounts, as Only me
  const PRIVACY = { PUBLIC_TO_EVERYONE: 'Everyone', MUTUAL_FOLLOW_FRIENDS: 'Friends', FOLLOWER_OF_CREATOR: 'Followers', SELF_ONLY: 'Only me' };
  const params = new URLSearchParams(location.search);
  let posted = false, creator = null, videos = [], pick = null, pickUrl = null, duration = 0, busy = false, working = false;

  // switched off in the dashboard: only admins get the page; everyone else sees a short note
  if (!Raise.tiktokVisible()) {
    document.querySelector('main.ts').innerHTML = `<section class="card ts-gate"><div class="ts-gate-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.7 5.7 0 1 0 4.9 5.7V9a7.4 7.4 0 0 0 4.3 1.4V7.3a4.3 4.3 0 0 1-3.2-1.5Z"/></svg></div>
      <h2>Post to TikTok is coming soon</h2><p class="muted">For now, optimize your video and upload it on tiktok.com.</p><a class="btn btn-accent" href="optimizer.html">Open the Optimizer</a></section>`;
    Raise.onAccount(() => { if (Raise.tiktokVisible()) location.reload(); });
    return;
  }
  const tt = (body) => API.fn('tiktok', body);
  const isAr = () => Raise.LANG === 'ar';
  const ttErr = (e) => {
    const code = e && e.code, st = e && e.status;
    if (code === 'timeout') return isAr() ? 'الخادم تأخر بالرد — جرّب مرة ثانية.' : 'The server took too long to answer — try again.';
    if (code === 'offline' || st === 0) return isAr() ? 'ما قدرنا نوصل للخادم — تأكد من اتصالك وجرّب مرة ثانية.' : 'Could not reach the server — check your connection and try again.';
    if (st === 401 || st === 403) return isAr() ? 'انتهت جلسة رايز — سجّل دخولك من جديد بعدين اربط تيك توك.' : 'Your Rise session expired — sign in again, then connect TikTok.';
    if (st === 404) return isAr() ? 'خدمة ربط تيك توك مو منشورة على الخادم بعد — تواصل مع الدعم.' : 'The TikTok linking service is not deployed on the server yet — contact support.';
    if (st >= 500) return isAr() ? 'خدمة ربط تيك توك فيها عطل مؤقت — جرّب بعد شوي.' : 'The TikTok linking service hit a temporary error — try again shortly.';
    return (e && e.message) || (isAr() ? 'صار خطأ — جرّب مرة ثانية.' : 'Something went wrong — please try again.');
  };
  // returning from TikTok's OAuth page: the server sends us back with ?connected=1 or ?error=…
  (function oauthReturn() {
    const err = params.get('error') || params.get('tiktok_error');
    const ok = params.get('connected') || params.get('tiktok_connected');
    if (!err && !ok) return;
    ['error', 'tiktok_error', 'connected', 'tiktok_connected', 'code', 'state'].forEach((k) => params.delete(k));
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
    setTimeout(() => toast(err
      ? (isAr() ? 'ما اكتمل ربط تيك توك — جرّب مرة ثانية ووافق على الصلاحيات.' : 'TikTok linking did not finish — try again and allow the permissions.')
      : (isAr() ? 'تم ربط حساب تيك توك ✓' : 'TikTok account connected ✓'), 5000), 400);
  })();
  const fmtDur = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  $('#maxsize').textContent = fmtBytes(C.maxFileBytes);
  $('#beta').hidden = AUDITED;

  /* ── account ─────────────────────────────────────────────────────────── */
  function gate(which) {
    $('#gate').hidden = !which; $('#studio').hidden = !!which; $('#acc-on').hidden = !!which;
    ['gate-loading', 'acc-rise', 'acc-connect'].forEach((x) => ($('#' + x).hidden = x !== which));
  }
  async function loadAccount() {
    if (!API) { gate('acc-rise'); $('#acc-rise p').textContent = 'Posting to TikTok needs the Rise server.'; return; }
    if (!API.signedIn()) { creator = null; gate('acc-rise'); return; }
    gate('gate-loading');
    $('#gate-loading-t').textContent = isAr() ? 'نتحقق من ربط تيك توك…' : 'Checking your TikTok link…';
    try {
      // never leave the spinner hanging on a slow function: 12s, then a retry state
      const r = await Promise.race([
        tt({ action: 'creator' }),
        new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout', status: 0 })), 12000)),
      ]);
      if (!r.connected) { creator = null; gate('acc-connect'); return; }
      creator = r.creator || {};
      const av = creator.creator_avatar_url || 'assets/icon-192.png';
      const whoImg = $('#who-img'); whoImg.onerror = () => { whoImg.onerror = null; whoImg.src = 'assets/icon-192.png'; };
      whoImg.src = av; $('#pv-av').src = av;
      $('#who-name').textContent = creator.creator_nickname || 'TikTok';
      $('#who-user').textContent = creator.creator_username ? '@' + creator.creator_username : '';
      $('#pv-user').textContent = creator.creator_username ? '@' + creator.creator_username : '@' + (creator.creator_nickname || 'you');
      if (creator.blocked) toast('TikTok says this account can’t post more right now — try again later.', 5000);
      gate(null); fillCreator(); paintPost();
    } catch (e) {
      gate('acc-connect');
      const box = $('#connect-error');
      box.hidden = false; box.textContent = ttErr(e);
      $('#connect-retry').hidden = false;
      toast(ttErr(e), 5000);
    }
  }
  $('#connect-retry').addEventListener('click', () => { $('#connect-error').hidden = true; $('#connect-retry').hidden = true; loadAccount(); });

  $('#connect').addEventListener('click', async () => {
    const b = $('#connect'), was = b.textContent;
    b.disabled = true; b.textContent = isAr() ? 'نحوّلك لتيك توك…' : 'Taking you to TikTok…';
    $('#connect-error').hidden = true; $('#connect-retry').hidden = true;
    try {
      const r = await tt({ action: 'connect', next: 'tiktok.html' + (pick ? '?id=' + encodeURIComponent(pick.id) : '') });
      if (!r || !/^https:\/\//.test(r.url || '')) throw Object.assign(new Error('bad url'), { code: 'badurl', status: 502 });
      location.href = r.url;
    } catch (e) {
      b.disabled = false; b.textContent = was;
      const box = $('#connect-error');
      box.hidden = false; box.textContent = ttErr(e);
      $('#connect-retry').hidden = false;
      toast(ttErr(e), 5000);
    }
  });
  $('#disconnect').addEventListener('click', async () => {
    if (!confirm(isAr() ? 'تفك ربط حساب تيك توك من رايز؟' : 'Disconnect your TikTok account from Rise?')) return;
    const b = $('#disconnect'); b.disabled = true;
    try {
      await tt({ action: 'disconnect' });
      creator = null; gate('acc-connect');
      toast(isAr() ? 'تم فك ربط تيك توك' : 'TikTok disconnected');
    } catch (e) { toast(ttErr(e), 5000); }
    finally { b.disabled = false; }
  });

  // the creator's own settings decide what the form offers
  function fillCreator() {
    const sel = $('#privacy'), opts = (creator.privacy_level_options || []).filter((o) => PRIVACY[o] && (AUDITED || o === 'SELF_ONLY'));
    sel.innerHTML = '<option value="" selected disabled>Choose…</option>' + opts.map((o) => `<option value="${o}">${esc(PRIVACY[o])}</option>`).join('');
    [['comment', creator.comment_disabled], ['duet', creator.duet_disabled], ['stitch', creator.stitch_disabled]].forEach(([k, off]) => {
      const i = $('#a-' + k); i.checked = false; i.disabled = !!off; i.closest('label').classList.toggle('off', !!off);
    });
    brandRules();
  }

  /* ── 1 · select a video ──────────────────────────────────────────────── */
  const VID_IC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 10 5-3v10l-5-3"/></svg>';
  async function loadRecent() {
    videos = await Recent.list();
    $('#recent-box').hidden = !videos.length;
    $('#vids').innerHTML = videos.map((v) => `<button type="button" class="ts-vid" data-id="${esc(v.id)}"><i>${VID_IC}</i>
      <span><b>${esc(v.name)}</b><small>${fmtBytes(v.size)}${v.res ? ' · ' + esc(v.res) : ''} · ${ago(v.ts)}</small></span></button>`).join('');
    const want = params.get('id');
    if (want && !pick) { const v = videos.find((x) => x.id === want); if (v) { const full = await Recent.get(v.id); if (full) choose(full, 'ready'); } }
  }
  $('#vids').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-id]'); if (!b || busy) return;
    const v = videos.find((x) => x.id === b.dataset.id); if (!v) return;
    const full = await Recent.get(v.id);
    if (full) choose(full, 'ready'); else toast('That file is no longer stored on this device.');
  });

  const drop = $('#drop'), input = $('#file');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => e.dataTransfer.files[0] && optimize(e.dataTransfer.files[0]));
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => { if (input.files[0]) optimize(input.files[0]); input.value = ''; });

  function status(text, cls, pct) {
    const s = $('#f-status'); s.textContent = text; s.className = 'ts-file-st' + (cls ? ' ' + cls : '');
    $('#f-bar-w').hidden = pct == null; if (pct != null) $('#f-bar').style.width = pct + '%';
  }
  // a new file: the same native Prism patch the Optimizer uses (header only — the picture is never re-encoded)
  async function optimize(f) {
    if (busy || working) return;
    if (/webm|x-matroska|avi/i.test(f.type) || /\.(webm|mkv|avi)$/i.test(f.name)) return toast('This format isn’t supported — export the video as MP4 or MOV.', 4500);
    if (f.size > C.maxFileBytes) return toast(`That file is ${fmtBytes(f.size)} — the limit is ${fmtBytes(C.maxFileBytes)}.`);
    if (!E()) return toast('Still loading — try again in a second.');
    if (C.maintenance) return toast(C.maintenanceText || 'Processing is paused for maintenance — try again in a few minutes.', 4000);
    working = true; pick = null; showEdit({ name: f.name, size: f.size }); status('Reading video…', 'busy', 5);
    let info, job, cost = 0;
    try {
      info = await E().analyse(f);
      // Prism 3.5 for every video (editor exports and iPhone clips), the same as the optimizer
      const method = 'timecode';
      cost = E().cost(info);
      job = await Account.spend(cost, f.size, method);
      if (!job) throw Object.assign(new Error(`Not enough credits — this video costs ${cost}. Refill on Monday or top up in the Shop.`), { quiet: true });
      const r = await E().patch(f, { method, stripMetadata: true, hvc1: true }, (s, p) => status(s, 'busy', Math.max(8, p)));
      const name = f.name.replace(/\.(mp4|mov|m4v)$/i, '') + '_rise.mp4';
      const rec = { id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), name, size: r.blob.size, ts: Date.now(), blob: r.blob, res: info.width ? `${info.width}×${info.height}` : '', fps: info.fps, method };
      await Recent.add(rec); loadRecent();
      report('done', method, { mb: Math.round(f.size / 1048576), codec: info.videoCodec, w: info.width, h: info.height, fps: info.fps, from: 'tiktok' });
      rec.src = f; // the untouched original, for the preview only (phones can't play the Prism file itself)
      working = false; choose(rec, 'fresh');
      if (info.converted) { status('Shrunk by iPhone — it will post, but for full quality pick the original from Files (steps above)', 'warn'); Raise.showIosGuide(); }
    } catch (e) {
      working = false;
      if (job) Promise.resolve(Account.refund(cost, job)).catch(() => {});
      if (!e.quiet) report('process-error', e.message, { mb: Math.round(f.size / 1048576), code: e.code, from: 'tiktok' });
      status(e.quiet ? e.message : (e.code === 'nomoov' ? 'This video isn’t finished saving — export it again, then try.' : 'This file couldn’t be prepared. Export it again or pick another copy.'), 'bad');
      toast(e.message, 4500); paintPost();
    }
  }

  /* ── 2 · details ─────────────────────────────────────────────────────── */
  function showEdit(meta) {
    $('#pick').hidden = true; $('#edit').hidden = false;
    $('#f-name').textContent = meta.name; $('#f-meta').textContent = fmtBytes(meta.size);
    $('#done').hidden = true; $('#prog').hidden = true;
    if (!pick) { $('#pv').removeAttribute('src'); $('#cover-v').removeAttribute('src'); }
    paintPost();
  }
  function choose(v, how) {
    pick = v; posted = false; showEdit(v);
    status(how === 'fresh' ? 'Optimized with Rise — ready for TikTok' : 'Optimized with Rise · ready to post', '');
    if (pickUrl) URL.revokeObjectURL(pickUrl);
    pickUrl = URL.createObjectURL(v.src || v.blob); duration = 0;
    const pv = $('#pv'), cv = $('#cover-v');
    pv.src = pickUrl; cv.src = pickUrl; $('#nopv').hidden = true;
    pv.play()?.catch(() => {});
    // a Prism file from an earlier visit may not play in a phone browser; say so instead of a black box
    setTimeout(() => { if (pick === v && !pv.videoWidth) $('#nopv').hidden = false; }, 2500);
    pv.onloadedmetadata = () => {
      duration = isFinite(pv.duration) ? pv.duration : 0;
      $('#f-meta').textContent = [fmtBytes(v.size), duration ? fmtDur(duration) : '', v.res, v.fps ? v.fps + 'fps' : ''].filter(Boolean).join(' · ');
      $('#cover').max = duration || 0; $('#cover').value = 0; paintPost();
    };
    cv.onloadedmetadata = () => { cv.currentTime = 0.05; }; // paint the first frame instead of black
    history.replaceState(null, '', 'tiktok.html?id=' + encodeURIComponent(v.id));
    paintPost();
  }
  function back() {
    if (busy || working) return;
    posted = false;
    pick = null; if (pickUrl) URL.revokeObjectURL(pickUrl); pickUrl = null;
    $('#pv').removeAttribute('src'); $('#cover-v').removeAttribute('src');
    $('#edit').hidden = true; $('#pick').hidden = false;
    history.replaceState(null, '', 'tiktok.html');
  }
  $('#replace').addEventListener('click', back);
  $('#discard').addEventListener('click', () => {
    if (busy) return;
    $('#title').value = ''; $('#count').textContent = '0'; $('#pv-cap').textContent = '';
    $('#privacy').value = ''; $('#disclose').checked = false; $('#b-own').checked = $('#b-paid').checked = false;
    if (creator) fillCreator();
    back();
  });

  // caption: counter, live preview, # and @ helpers
  const title = $('#title');
  title.addEventListener('input', () => { $('#count').textContent = title.value.length; $('#pv-cap').textContent = title.value; });
  document.querySelector('.ts-desc-bar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ins]'); if (!b) return;
    const s = title.selectionStart ?? title.value.length, pre = title.value.slice(0, s), add = (pre && !/\s$/.test(pre) ? ' ' : '') + b.dataset.ins;
    title.value = pre + add + title.value.slice(title.selectionEnd ?? s);
    title.focus(); title.selectionStart = title.selectionEnd = s + add.length; title.dispatchEvent(new Event('input'));
  });
  // cover: the frame TikTok shows first
  $('#cover').addEventListener('input', (e) => { const t = +e.target.value; $('#cover-v').currentTime = t; const pv = $('#pv'); pv.pause(); pv.currentTime = t; });
  $('#cover').addEventListener('change', () => $('#pv').play()?.catch(() => {}));

  // branded content can't be private; the consent line names the policies that apply
  function brandRules() {
    const on = $('#disclose').checked, paid = on && $('#b-paid').checked, own = on && $('#b-own').checked;
    $('#brand').hidden = !on;
    $('#brand-need').hidden = !on || own || paid;
    const self = $('#privacy option[value="SELF_ONLY"]');
    if (self) {
      self.disabled = paid;
      self.textContent = paid ? 'Only me — not available for branded content' : 'Only me';
      if (paid && $('#privacy').value === 'SELF_ONLY') $('#privacy').value = '';
    }
    $('#consent').innerHTML = paid
      ? 'By posting, you agree to TikTok\'s <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a> and <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.'
      : 'By posting, you agree to TikTok\'s <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.';
    paintPost();
  }
  ['#disclose', '#b-own', '#b-paid'].forEach((s) => $(s).addEventListener('change', brandRules));
  $('#privacy').addEventListener('change', paintPost);

  // why Post is off, in one line
  function blocker() {
    if (!creator) return 'Connect your TikTok account first.';
    if (creator.blocked) return creator.blocked;
    if (!pick) return 'Choose a video.';
    const max = +creator.max_video_post_duration_sec || 0;
    if (max && duration > max + 0.5) return `This video is longer than your account can post (${fmtDur(max)} max).`;
    if ($('#disclose').checked && !$('#b-own').checked && !$('#b-paid').checked) return 'Choose how the video is promotional.';
    return '';
  }
  function paintPost() {
    const why = blocker();
    // once a video is posted, Post stays off until another video is picked (no double posts by a second tap)
    $('#post').disabled = posted || busy || working || !!why || !$('#privacy').value;
    $('#post').title = why || (!$('#privacy').value ? 'Choose who can watch this video.' : '');
  }

  /* ── posting ─────────────────────────────────────────────────────────── */
  const step = (s, p) => { $('#p-step').textContent = s; $('#p-pct').textContent = Math.round(p) + '%'; $('#p-bar').style.width = p + '%'; };
  async function putChunk(uploadUrl, blob, start, end, total, attempt = 0) {
    const r = await fetch(API.url + '/functions/v1/tiktok?action=put', {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + (await API.token()), 'Content-Type': 'application/octet-stream', 'x-upload-url': uploadUrl, 'x-range': `bytes ${start}-${end - 1}/${total}` },
      body: blob.slice(start, end),
    }).catch(() => null);
    if (r && r.ok) return;
    if (attempt < 2) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); return putChunk(uploadUrl, blob, start, end, total, attempt + 1); }
    const b = r ? await r.json().catch(() => ({})) : {};
    throw new Error(b.error || 'The upload was interrupted — check your connection and try again.');
  }

  const AR = Raise.LANG === 'ar';
  async function send(mode) {
    if (busy || !pick) return;
    busy = true; paintPost(); $('#prog').hidden = false; $('#done').hidden = true;
    // a phone that locks its screen mid-upload drops the connection: keep it awake while sending
    let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch {}
    const blob = pick.blob, size = blob.size;
    try {
      step('Getting TikTok ready…', 2);
      const body = { action: 'init', mode, size };
      if (mode === 'post') body.post_info = {
        title: title.value.trim(), privacy_level: $('#privacy').value,
        disable_comment: !$('#a-comment').checked, disable_duet: !$('#a-duet').checked, disable_stitch: !$('#a-stitch').checked,
        brand_content_toggle: $('#disclose').checked && $('#b-paid').checked, brand_organic_toggle: $('#disclose').checked && $('#b-own').checked,
        video_cover_timestamp_ms: Math.round(+$('#cover').value * 1000) || 0,
      };
      const init = await tt(body);
      for (let i = 0; i < init.count; i++) {
        const start = i * init.chunk, end = i === init.count - 1 ? size : start + init.chunk;
        step(AR ? `نرفع… ${fmtBytes(start)} من ${fmtBytes(size)} — خلّ الصفحة مفتوحة` : `Uploading… ${fmtBytes(start)} of ${fmtBytes(size)} — keep this page open`, 4 + (90 * start) / size);
        await putChunk(init.upload_url, blob, start, end, size);
      }
      step('TikTok is processing your video…', 95);
      const st = await watch(init.publish_id, mode);
      step('Done', 100);
      finish(mode, st); posted = true;
      report('done', 'tiktok-' + mode, { mb: Math.round(size / 1048576), status: st.status });
    } catch (e) {
      const msg = friendly(e);
      step('Failed', 0); toast(msg, 6000);
      $('#done').hidden = false; $('#done').className = 'ts-done bad'; $('#done').textContent = msg;
      report('process-error', 'tiktok: ' + (e.code || '') + ' ' + e.message, { mb: Math.round(size / 1048576), mode });
      if (e.code === 'connect') loadAccount();
    } finally { busy = false; paintPost(); try { lock && lock.release(); } catch {} }
  }
  $('#post').addEventListener('click', () => send('post'));

  // TikTok downloads the chunks and publishes on its side; ask until it says where it ended up
  async function watch(id, mode) {
    const until = Date.now() + 4 * 60000;
    let last = { status: 'PROCESSING_UPLOAD' };
    while (Date.now() < until) {
      await new Promise((ok) => setTimeout(ok, 3000));
      try { last = await tt({ action: 'status', publish_id: id }); } catch { continue; }
      if (last.status === 'FAILED') { const e = new Error(last.fail_reason || 'TikTok could not publish the video'); e.code = last.fail_reason; throw e; }
      if (last.status === 'PUBLISH_COMPLETE') return last;
    }
    return last; // still processing: it finishes on TikTok's side
  }

  function finish(mode, st) {
    const box = $('#done'); box.hidden = false; box.className = 'ts-done good';
    const profile = creator && creator.creator_username ? `https://www.tiktok.com/@${encodeURIComponent(creator.creator_username)}` : 'https://www.tiktok.com/';
    if (st.status === 'PUBLISH_COMPLETE') box.innerHTML = `<b>Posted ✓</b><span>Your video is on TikTok. It can take a minute to show on your profile.</span><a class="btn btn-sm btn-white" href="${profile}" target="_blank" rel="noopener">Open TikTok</a>`;
    else box.innerHTML = `<b>Uploaded ✓</b><span>TikTok is still processing it — it will appear on your profile in a few minutes.</span><a class="btn btn-sm btn-white" href="${profile}" target="_blank" rel="noopener">Open TikTok</a>`;
  }

  const FRIENDLY = {
    unaudited_client_can_only_post_to_private_accounts: 'Until TikTok approves Rise, your TikTok account has to be private. In the TikTok app: Profile → ☰ → Settings and privacy → Privacy → turn on Private account. Then try again.',
    privacy_level_option_mismatch: 'That privacy option isn’t available for your account — choose another one.',
    spam_risk_too_many_posts: 'TikTok says you’ve posted a lot today — try again later.',
    spam_risk_user_banned_from_posting: 'TikTok isn’t letting this account post right now.',
    reached_active_user_cap: 'Rise has reached TikTok’s daily posting limit — try again tomorrow.',
    access_token_invalid: 'Your TikTok sign-in expired — connect TikTok again.',
    scope_not_authorized: 'Rise wasn’t given permission to post — connect TikTok again and allow posting.',
    file_format_check_failed: 'TikTok couldn’t read this video. Try another export.',
    duration_check_failed: 'This video is too long or too short for TikTok.',
    frame_rate_check_failed: 'TikTok doesn’t accept this frame rate.',
    picture_size_check_failed: 'TikTok doesn’t accept this video size.',
  };
  const friendly = (e) => FRIENDLY[e.code] || (e.status === 401 ? 'Your TikTok sign-in expired — connect TikTok again.' : e.message || 'Something went wrong — please try again.');

  // signing in or out of Rise on this page changes what is shown
  let signed = !!(API && API.signedIn());
  Raise.onAccount(() => { const now = !!(API && API.signedIn()); if (now !== signed && !busy) { signed = now; loadAccount(); } });
  loadRecent();
  loadAccount();
})();
