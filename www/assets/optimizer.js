/* Rise — optimizer page */
(function () {
  'use strict';
  const { $, $$, esc, C, Account, Recent, toast, openModal, fmtBytes, ago, report, IOS, ANDROID, PHONE, shareableFile, shareVideo, saveVideo } = window.Raise;
  // what a report says about the file: its format only, never its contents
  const fileFacts = (f, i) => Object.assign({ ext: (f.name.match(/\.\w+$/) || [''])[0].toLowerCase(), type: f.type, mb: Math.round(f.size / 1048576) },
    i ? { hdr: i.hdr, transfer: i.video && i.video.transfer, codec: i.videoCodec, rawCodec: i.video && i.video.codec, w: i.width, h: i.height, fps: i.fps, vfr: i.vfr, sec: Math.round(i.duration), audio: i.audioCodec, mov: i.isMov, frag: i.fragmented, mbps: Math.round((i.bitrate || 0) / 1e6) } : {});
  const E = window.RaiseEngine;
  const toTikTok = new URLSearchParams(location.search).get('to') === 'tiktok';
  let file = null, info = null, out = null, url = null, loadSeq = 0, busy = false;
  const AR = () => document.documentElement.lang === 'ar';

  $('#maxsize').textContent = fmtBytes(C.maxFileBytes);
  /* method picker — remembered per device */
  // phones can't play a Prism file themselves (it is built for TikTok's servers), so there it goes out through Post to TikTok
  const NOTES = {
    hdq: 'The HD quality method — natural length, best when your clip has sound (AAC), even quiet sound. Without sound, Rise uses Prism 3.5 instead and tells you.',
    smooth: 'Smooth 120 keeps every frame of a 60/120 fps clip: the file reads as about 30 fps, the length shown grows (×2 at 60 fps, ×4 at 120 fps) and it plays slowly on a computer.',
    frames: PHONE
      ? 'For videos exported from an editor like CapCut or Premiere (H.264). Upload it from TikTok Studio in your browser.'
      : 'For videos exported from an editor like CapCut or Premiere (H.264). Upload it from TikTok Studio.',
    timecode: 'For every video — editor exports (H.264) and iPhone clips (HEVC). Keeps the quality you made, 4K and 120 fps included.',
  };
  NOTES.clean = 'No TikTok trick — just a tidy, fast-starting MP4 without hidden location data. For Instagram, YouTube or sharing.';
  // 0–100: how well this file will survive TikTok as it is (size is not a problem)
  function readiness(i) {
    let s = 100;
    if (!['H.264', 'HEVC'].includes(i.videoCodec)) s -= 30;
    if (i.vfr) s -= 15;
    if (i.fps && i.fps < 50) s -= 6;
    if (i.audio && i.audioCodec !== 'AAC') s -= 5;
    return Math.max(5, s);
  }
  const costOf = (i) => E.cost(i);
  function paintReady() {
    if (!info) return;
    const sc = readiness(info), box = $('#ready');
    box.hidden = false;
    box.style.setProperty('--p', sc);
    box.className = 'ready ' + (sc >= 85 ? 'good' : sc >= 60 ? 'warn' : 'bad');
    $('[data-score]', box).textContent = sc;
    $('[data-ready-note]', box).textContent = sc >= 85 ? 'Ready — TikTok should keep this at full quality.' : 'See the notes above for what to change.';
    const a = Account.get();
    $('#f-cost').textContent = a && (a.plan === 'premium' || a.isAdmin) ? 'Free' : `${costOf(info)} credits`;
  }

  // HD quality (Prism 3.6) is the default for TikTok videos: it needs AAC sound in the clip.
  // Without sound — or if anything about the file stops it — the engine falls back to Prism 3.5
  // (timecode) and says so. Clean stays for other apps. Nothing is ever re-saved.
  let method = 'hdq';
  const autoFor = () => 'hdq';
  const runAs = (m) => m;
  const ENGINES = {
    hdq: ['Prism 3.6', 'HD quality', [['ok', 'Your file exactly as you made it — nothing re-saved'], ['ok', 'Keeps 4K, 120 fps, HDR and every track'], ['ok', 'Works best when your clip has sound (AAC)'], ['ok', 'No sound? Prism 3.5 is used instead — you are told']]],
    timecode: ['Prism 3.5', 'All videos', [['ok', 'Your file exactly as you made it — nothing re-saved'], ['ok', 'For every video: editor exports and iPhone clips'], ['ok', 'Keeps 4K, 120 fps, HDR and every track'], ['ok', 'Verified on TikTok: served as the original']]],
    smooth: ['Smooth 120', 'Every frame kept', [['ok', 'Every frame of your 60/120 fps clip stays'], ['ok', 'Your file exactly as you made it — nothing re-saved'], ['no', 'The length shown grows ×2–×4'], ['no', 'Plays slowly on a computer']]],
    clean: ['Clean', 'Other apps', [['ok', 'Starts instantly when played'], ['ok', 'Removes hidden data like your location'], ['ok', 'For Instagram, YouTube and sharing'], ['no', 'No TikTok quality trick']]]
  };
  function paintEngine() {
    const E2 = ENGINES[method];
    $('#eng-name').textContent = E2[0]; $('#eng-badge').textContent = E2[1];
    $('#eng-checks').innerHTML = E2[2].map(([k, t]) => `<li class="${k}">${esc(t)}</li>`).join('');
  }
  // the link check at the foot of the drop panel opens the analyzer with the link
  $('#op-link').addEventListener('submit', (e) => {
    e.preventDefault();
    const u = e.target.url.value.trim();
    if (!/tiktok\.com\//i.test(u)) return toast('Paste a tiktok.com video link.');
    location.href = 'analytics.html?url=' + encodeURIComponent(u);
  });

  function setMethod(m, picked) {
    if (m === 'auto') m = info ? autoFor(info) : 'hdq';
    method = NOTES[m] ? m : 'hdq';
    document.querySelectorAll('#methods button').forEach((b) => { const on = b.dataset.method === method; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    $('#method-note').textContent = NOTES[method];
    paintEngine();
    $('#method-auto').hidden = !picked;
    if (picked) $('#method-auto').textContent = method === 'smooth' ? 'Smooth 120 is set for this video.' : method === 'hdq' ? 'Prism 3.6 (HD quality) is set for this video.' : 'Prism 3.5 is set for this video.';
    $('#clean-opts').hidden = method !== 'clean';
  }
  $('#methods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-method]'); if (!b) return;
    setMethod(b.dataset.method, false);
  });
  setMethod(method);


  /* ── device flow (Apple / Android / PC): auto-detected, switchable ── */
  const TT_URL = 'https://www.tiktok.com/tiktokstudio/upload?from=upload';
  let device = IOS ? 'ios' : ANDROID ? 'android' : 'pc';
  try { const saved = localStorage.getItem('raise.device'); if (['ios', 'android', 'pc'].includes(saved)) device = saved; } catch {}
  const HOW = {
    ios: [
      ['Export at 60 fps, with sound', 'From the camera or your editor, as H.264 or HEVC. Any sound, even quiet — the HD method needs it.'],
      ['Pick the video here', 'From Browse → Files. Save it there first: Photos → Share → Save to Files. Picking from the Photos library can shrink it to 30 fps.'],
      ['Prepare it', 'One tap, a few seconds, all on your iPhone.'],
      ['Save it', 'Tap Share / Save and choose Save to Files — not Photos, Photos shrinks it.'],
      ['Upload it on TikTok', 'The upload button opens TikTok Studio in the browser. Pick the _rise file from Files, keep privacy on Everyone, and post it exactly as it is — no added sound, no trimming.']
    ],
    android: [
      ['Export at 60 fps, with sound', 'From the camera or your editor, as H.264 or HEVC. Any sound, even quiet — the HD method needs it.'],
      ['Pick the video here', 'Straight from your gallery or files.'],
      ['Prepare it', 'One tap, a few seconds, all on your phone.'],
      ['Save it', 'It lands in your Downloads folder.'],
      ['Upload it on TikTok', 'The upload button opens the upload page in Chrome, not the TikTok app — the app re-compresses. Pick the _rise file from Downloads, keep privacy on Everyone, and post it exactly as it is.']
    ],
    pc: [
      ['Export at 60 fps, with sound', 'From your editor, as H.264 or HEVC. Any sound, even quiet — the HD method needs it.'],
      ['Drop the video here', 'Drag it onto the tool or pick it from your computer.'],
      ['Prepare it', 'One click, a few seconds, all in your browser.'],
      ['Save it', 'It downloads to your Downloads folder.'],
      ['Upload it on TikTok', 'The upload button opens TikTok Studio in a new tab. Drag the _rise file in, keep privacy on Everyone, and post it exactly as it is — no added sound, no trimming.']
    ]
  };
  const HOW_AR = {
    ios: [
      ['صدّر 60 فريم وفيه صوت', 'من الكاميرا أو محررك، بصيغة H.264 أو HEVC. أي صوت ولو خفيف — طريقة الجودة العالية تحتاجه.'],
      ['اختر المقطع هنا', 'من تصفح ← الملفات. احفظه هناك أول: الصور ← مشاركة ← حفظ في الملفات. الاختيار من مكتبة الصور ممكن ينزّله لـ30 فريم.'],
      ['جهّزه', 'ضغطة وحدة وخلال ثواني، كل شي على آيفونك.'],
      ['احفظه', 'اضغط مشاركة / حفظ واختر حفظ في الملفات — مو الصور، الصور تصغّره.'],
      ['ارفعه على تيك توك', 'زر الرفع يفتح TikTok Studio بالمتصفح. اختر ملف _rise من الملفات، خلّ الخصوصية «الجميع»، وانشره زي ما هو — بدون إضافة صوت أو قص.']
    ],
    android: [
      ['صدّر 60 فريم وفيه صوت', 'من الكاميرا أو محررك، بصيغة H.264 أو HEVC. أي صوت ولو خفيف — طريقة الجودة العالية تحتاجه.'],
      ['اختر المقطع هنا', 'من المعرض أو الملفات مباشرة.'],
      ['جهّزه', 'ضغطة وحدة وخلال ثواني، كل شي على جوالك.'],
      ['احفظه', 'ينحفظ في مجلد التنزيلات.'],
      ['ارفعه على تيك توك', 'زر الرفع يفتح صفحة الرفع في كروم مو في تطبيق تيك توك — التطبيق يضغط المقطع. اختر ملف _rise من التنزيلات، خلّ الخصوصية «الجميع»، وانشره زي ما هو.']
    ],
    pc: [
      ['صدّر 60 فريم وفيه صوت', 'من محررك، بصيغة H.264 أو HEVC. أي صوت ولو خفيف — طريقة الجودة العالية تحتاجه.'],
      ['اسحب المقطع هنا', 'اسحبه للأداة أو اختره من كمبيوترك.'],
      ['جهّزه', 'ضغطة وحدة وخلال ثواني، كل شي داخل متصفحك.'],
      ['احفظه', 'ينحفظ في مجلد التنزيلات.'],
      ['ارفعه على تيك توك', 'زر الرفع يفتح TikTok Studio في تبويب جديد. اسحب ملف _rise للصفحة، خلّ الخصوصية «الجميع»، وانشره زي ما هو — بدون إضافة صوت أو قص.']
    ]
  };
  function paintDevice() {
    document.querySelectorAll('#dev-pick button').forEach((b) => { const on = b.dataset.device === device; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    const steps = (AR() ? HOW_AR : HOW)[device];
    $('#how5').innerHTML = steps.map(([t, d], i) => `<li><i>${i + 1}</i><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('');
    paintDoneSteps();
  }
  function paintDoneSteps() {
    const el = $('#pd-steps'); if (!el) return;
    const T = {
      ios: ['<b>1 · Save the video</b> — tap Share / Save and choose <b>Save to Files</b>, not Photos.',
            '<b>2 · Upload it on TikTok</b> — the button opens TikTok Studio in the browser. Pick the <b>_rise</b> file from Files; if the app opens instead, copy the link and paste it in the browser.'],
      android: ['<b>1 · Save the video</b> — it lands in <b>Downloads</b>.',
            '<b>2 · Upload it on TikTok</b> — the button opens the upload page in <b>Chrome</b>, not the app. Pick the <b>_rise</b> file from Downloads; if it does not open, copy the link, paste it in the address bar, and turn on <b>Desktop site</b> if no upload button shows.'],
      pc: ['<b>1 · Save the video</b> — it downloads to <b>Downloads</b>.',
            '<b>2 · Upload it on TikTok</b> — the button opens <b>TikTok Studio</b> in a new tab. Drag the <b>_rise</b> file in and post.']
    };
    const T_AR = {
      ios: ['<b>1 · احفظ الفيديو</b> — اضغط مشاركة / حفظ واختر <b>حفظ في الملفات</b>، مو الصور.',
            '<b>2 · ارفعه على تيك توك</b> — الزر يفتح TikTok Studio بالمتصفح. اختر ملف <b>_rise</b> من الملفات؛ وإذا فتح التطبيق بداله، انسخ الرابط والصقه بالمتصفح.'],
      android: ['<b>1 · احفظ الفيديو</b> — ينحفظ في <b>التنزيلات</b>.',
            '<b>2 · ارفعه على تيك توك</b> — الزر يفتح صفحة الرفع في <b>كروم</b> مو في التطبيق. اختر ملف <b>_rise</b> من التنزيلات؛ وإذا ما انفتحت، انسخ الرابط والصقه في شريط العنوان، وفعّل <b>موقع سطح المكتب</b> إذا ما ظهر زر الرفع.'],
      pc: ['<b>1 · احفظ الفيديو</b> — ينحفظ في <b>التنزيلات</b>.',
            '<b>2 · ارفعه على تيك توك</b> — الزر يفتح <b>TikTok Studio</b> في تبويب جديد. اسحب ملف <b>_rise</b> للصفحة وانشره.']
    };
    el.innerHTML = (AR() ? T_AR : T)[device].map((h, i) => `<li><i>${i + 1}</i><span>${h}</span></li>`).join('');
  }
  $('#dev-pick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-device]'); if (!b) return;
    device = b.dataset.device;
    try { localStorage.setItem('raise.device', device); } catch {}
    paintDevice();
  });
  // the upload page must open in the browser, never inside the TikTok app:
  // iPhone through Chrome's link scheme, Android through an intent pinned to the
  // browser in use (Chrome / Samsung / Edge / Firefox / Opera) with a fallback
  function openUpload(e) {
    if (device === 'ios' && IOS) {
      e.preventDefault();
      const t = setTimeout(() => { if (!document.hidden) $('#no-chrome').hidden = false; }, 1600);
      document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(t); }, { once: true });
      location.href = TT_URL.replace(/^https:/, 'googlechromes:');
    } else if (device === 'android' && ANDROID) {
      e.preventDefault();
      const ua = navigator.userAgent;
      const pkg = /SamsungBrowser/i.test(ua) ? 'com.sec.android.app.sbrowser' : /EdgA/i.test(ua) ? 'com.microsoft.emmx' : /Firefox/i.test(ua) ? 'org.mozilla.firefox' : /OPR\//.test(ua) ? 'com.opera.browser' : 'com.android.chrome';
      const u = new URL(TT_URL);
      location.href = `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=${pkg};S.browser_fallback_url=${encodeURIComponent(TT_URL)};end`;
    }
  }
  $('#open-tt').addEventListener('click', openUpload);
  $('#to-tt').addEventListener('click', openUpload);
  $('#copy-tt').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(TT_URL); toast(AR() ? 'اننسخ رابط الرفع — الصقه في متصفحك.' : 'Upload link copied — paste it in your browser.'); }
    catch { toast(TT_URL, 6000); }
  });
  $('#another').addEventListener('click', () => { reset(); drop.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  paintDevice();

  const fmtDur = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function paintState() { const a = Account.get(); $('[data-signin-state]').textContent = a ? `${a.name} · ${a.plan}` : 'Guest'; }
  Raise.onAccount(paintState); document.addEventListener('DOMContentLoaded', paintState);

  const drop = $('#drop'), input = $('#file');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => e.dataTransfer.files[0] && load(e.dataTransfer.files[0]));
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => input.files[0] && load(input.files[0]));

  // saving lives in app.js (Raise.saveVideo): share sheet first on iOS, direct download on Android/desktop

  // the engine's errors in plain words
  const FRIENDLY = {
    nomoov: 'This video isn’t finished saving — export it again from your editor, then try.',
    nomdat: 'This file has no picture or sound in it.',
    broken: 'This file is damaged or cut short. Export it again or pick another copy.',
    offset: 'This file is damaged. Export it again or pick another copy.',
    empty: 'That file is empty — pick the exported video again.',
    aborted: 'Processing was cancelled — your original was left untouched.',
    frag: 'This file was saved in pieces (fragmented MP4) and Rise could not rebuild it, so Prism was NOT applied and quality would not be kept. Export it again from your editor as a normal MP4.',
    verify: 'Something didn’t check out, so your original was left untouched. Please try again.'
  };
  const FRIENDLY_AR = {
    nomoov: 'هالمقطع ما خلّص حفظه — صدّره من جديد من محررك وجرّب مرة ثانية.',
    nomdat: 'هالملف ما فيه صورة ولا صوت.',
    broken: 'هالملف تالف أو مقصوص — صدّره من جديد أو اختر نسخة ثانية.',
    offset: 'هالملف تالف — صدّره من جديد أو اختر نسخة ثانية.',
    empty: 'هالملف فاضي — اختر المقطع المصدّر من جديد.',
    aborted: 'أُلغيت المعالجة — ملفك الأصلي ما تغيّر.',
    frag: 'هالملف محفوظ على قطع (MP4 مجزّأ) وما قدرنا نعيد بناءه، فمعالجة Prism ما انطبقت والجودة ما بتنحفظ. صدّره من جديد من محررك كـ MP4 عادي.',
    verify: 'ما زبط التحقق، فخلّينا ملفك الأصلي مثل ما هو. جرّب مرة ثانية.'
  };
  const plain = (e) => (AR() ? FRIENDLY_AR : FRIENDLY)[e && e.code] || (e && e.message) || (AR() ? 'صار خطأ — جرّب مرة ثانية.' : 'Something went wrong — please try again.');

  function reset() {
    file = info = out = null; if (url) URL.revokeObjectURL(url); url = null;
    $('#filebox').hidden = true; drop.hidden = false; input.value = '';
    const dlb = $('#dl'), shb = $('#share');
    if (dlb.parentNode !== $('#go').parentNode) $('#go').parentNode.append(dlb);
    if (shb.parentNode !== $('#go').parentNode) $('#go').parentNode.append(shb);
    $('#term').hidden = false;
    $('#run').hidden = true; $('#dl').hidden = true; $('#share').hidden = true; $('#to-tt').hidden = true; $('#phone-note').hidden = true; $('#go').hidden = false; $('#go').disabled = false;
    $('#pd-compare').hidden = true; $('#o-1080').checked = false;
  }
  $('#clear').addEventListener('click', reset);

  async function load(f) {
    const seq = ++loadSeq;
    reset();
    // phones name and type videos in many ways: take anything that says it is a video, and let the reader decide
    if (/webm|x-matroska|avi|x-msvideo/i.test(f.type) || /\.(webm|mkv|avi)$/i.test(f.name)) return toast('This format isn’t supported — export the video as MP4 or MOV.', 4500);
    if (f.type && !/^video\//.test(f.type) && !/\.(mp4|mov|m4v|3gp)$/i.test(f.name)) return toast('Please choose a video file (MP4 or MOV).');
    if (f.size > C.maxFileBytes) return toast(`That file is ${fmtBytes(f.size)} — the limit is ${fmtBytes(C.maxFileBytes)}.`);
    if (PHONE && f.size > 300 * 1024 * 1024) toast(AR() ? 'ملف كبير على الجوال — خلّ الصفحة مفتوحة والشاشة شغالة لين يخلص الحفظ.' : 'Big file for a phone — keep this page open and the screen on until it is saved.', 5500);
    file = f; drop.hidden = true; $('#filebox').hidden = false;
    $('#fname').textContent = f.name; $('#fsub').textContent = 'Reading header…';
    try {
      const got = await E.analyse(f);
      if (seq !== loadSeq) return; // a newer file was picked meanwhile
      info = got;
    } catch (e) {
      if (seq !== loadSeq) return;
      report('file-error', e.message, Object.assign(fileFacts(f), { code: e.code }));
      $('#fsub').textContent = plain(e); $('#health').className = 'pill bad'; $('#health').textContent = 'Unsupported'; $('#go').disabled = true; return;
    }
    const cost = E.cost(info);
    $('#fsub').textContent = `${info.isMov ? 'QuickTime MOV' : 'MP4'} · ${info.fastStart ? 'header at front' : 'header at end'} · ${info.audioCodec} audio`;
    $('#f-size').textContent = fmtBytes(info.size);
    $('#f-res').textContent = info.width ? `${info.width}×${info.height}` : '—';
    $('#f-fps').textContent = info.fps ? `${info.fps}${info.vfr ? ' (VFR)' : ''}` : '—';
    $('#f-dur').textContent = fmtDur(info.duration);
    $('#f-codec').textContent = info.videoCodec;
    $('#f-bitrate').textContent = info.bitrate ? `${Math.round(info.bitrate / 1e5) / 10} Mbps` : '—';
    $('#f-frames').textContent = info.video && info.video.samples ? info.video.samples.toLocaleString('en-US') : '—';
    $('#f-sound').textContent = info.audio ? info.audioCodec : (AR() ? 'بدون صوت' : 'No sound');
    // Smooth 120 only helps high frame rates; 1080 conversion is opt-in, off by
    // default, and only offered when the clip is bigger than 1080p — 4K stays 4K
    const smoothBtn = document.querySelector('#methods [data-method="smooth"]');
    if (smoothBtn) { smoothBtn.disabled = !(info.fps >= 45); smoothBtn.title = smoothBtn.disabled ? (AR() ? 'يحتاج مقطع 60 أو 120 فريم' : 'Needs a 60 or 120 fps clip') : ''; }
    $('#opt1080').hidden = !(Math.min(info.width || 0, info.height || 0) > 1080);
    $('#o-1080').checked = false;
    $('#f-cost').textContent = Account.get() && (Account.get().plan === 'premium' || Account.get().isAdmin) ? 'Free' : `${cost} credits`;
    // the badge names the main problem instead of a vague "check export"
    const h = info.health, top = h.issues.filter((x) => x.level !== 'info');
    $('#health').className = 'pill ' + h.score;
    $('#health').innerHTML = top.length ? `<span>${esc(top[0].label)}</span>${top.length > 1 ? ` <span dir="ltr">+${top.length - 1}</span>` : ''}` : '<span>Excellent</span>';
    const already = info.patch ? [`<li class="bad">${esc('This file is already patched with Rise Prism — drop in your original export instead.')}</li>`] : [];
    $('#issues').innerHTML = already.concat(h.issues.map((i) => `<li class="${i.level}"><b>${esc(i.label)}</b><span>${esc(i.text)}</span></li>`)).join('');
    setMethod(method === 'clean' ? 'clean' : method === 'smooth' && info.fps >= 45 ? 'smooth' : 'hdq', method !== 'clean');
    if (info.converted) Raise.showIosGuide();
    paintReady();
  }

  function term(line, cls) { const t = $('#term'); t.insertAdjacentHTML('beforeend', `<div class="${cls || ''}">› ${esc(line)}</div>`); t.scrollTop = t.scrollHeight; }

  $('#go').addEventListener('click', async () => {
    if (!file || !info || busy) return;
    busy = true;
    try { await run(); } finally { busy = false; }
  });
  async function run() {
    const a = Account.get();
    if (!a) { openModal('signin'); return toast('Sign in to get your free weekly credits.'); }
    const cost = costOf(info);
    if (C.maintenance) return toast(C.maintenanceText || 'Processing is paused for maintenance — try again in a few minutes.', 4000);
    $('#go').disabled = true;
    let job;
    try { job = await Account.spend(cost, file.size, runAs(method)); }
    catch (e) { $('#go').disabled = false; return toast(/maintenance/.test(e.message) ? 'Processing is paused for maintenance — try again in a few minutes.' : /suspended/.test(e.message) ? 'This account is suspended. Contact support.' : e.message, 4500); }
    if (!job) { $('#go').disabled = false; return toast(`Not enough credits — this video costs ${cost}. Refill on Monday or top up in the Shop.`, 4000); } $('#run').hidden = false; $('#term').innerHTML = '';
    let lock = null; try { lock = navigator.wakeLock && await navigator.wakeLock.request('screen'); } catch {}
    term(`${C.engineName} · ${file.name}`, 'acc');
    const step = (s, p) => { $('#step').textContent = s; $('#pct').textContent = p + '%'; $('#bar').style.width = p + '%'; term(s); };
    try {
      // only the file's header is rewritten: the picture and sound stay byte-for-byte as exported.
      // The 1080p conversion is the one exception, and only when the user turned it on
      // themselves — it is off by default and 4K otherwise stays exactly as it is.
      let src = file; const m = method;
      const use1080 = $('#o-1080').checked && !$('#opt1080').hidden;
      if (use1080) {
        if (!window.RiseConvert || !RiseConvert.supported()) throw new Error(AR() ? 'هالمتصفح ما يقدر يحوّل لـ1080 — جرّب سفاري على الآيفون أو كروم على كمبيوتر، أو طفّ خيار التحويل.' : 'This browser cannot convert to 1080p — try Safari on iPhone or Chrome on a computer, or turn the conversion off.');
        term(AR() ? 'تحويل اختياري إلى 1080p على جهازك…' : 'Optional 1080p conversion on your device…');
        const c = await RiseConvert.convert(file, { maxShort: 1080 }, (t, p) => step(t, Math.round(p * 0.5)));
        src = new File([c.blob], file.name, { type: 'video/mp4' });
        term(`1080p: ${c.width}×${c.height} · ${c.fps} fps · ${c.codec}`);
      }
      const r = await E.patch(src, { method: runAs(m), stripMetadata: $('#o-meta').checked, hvc1: $('#o-hvc').checked }, use1080 ? (t, p) => step(t, 50 + Math.round(p * 0.5)) : step);
      if (lock) { lock.release().catch(() => {}); lock = null; }
      r.log.forEach((l) => term(l));
      if (r.fallback) toast(AR() ? `الطريقة المختارة ما انطبقت على هالمقطع (${r.fallback}) — استخدمنا ${r.methodUsed === 'hdq' ? 'الجودة العالية' : 'Prism 3.5'} بدالها.` : `The chosen method could not be applied to this clip (${r.fallback}) — ${r.methodUsed === 'hdq' ? 'HD quality' : 'Prism 3.5'} was used instead.`, 6500);
      if (r.defragmented) toast(AR() ? 'هالملف كان مجزّأ — أعدنا بناءه كـ MP4 عادي وطبقنا Prism عليه.' : 'This file was fragmented — Rise rebuilt it as a normal MP4 and applied Prism on top.', 5000);
      out = r.blob;
      step(`Done in ${Math.max(1, Math.round(r.ms))} ms`, 100);
      report('done', r.methodUsed || runAs(m), Object.assign(fileFacts(file, info), { ms: Math.round(r.ms), fallback: r.fallback || undefined }));
      term('Ready to save — download your optimized video.', 'ok');
      const name = file.name.replace(/\.(mp4|mov|m4v)$/i, '') + (use1080 ? '_1080' : '') + '_rise.mp4';
      const cmp = $('#pd-compare');
      cmp.hidden = false;
      cmp.innerHTML = AR()
        ? `<span>قبل: <b>${info.fps || '—'} فريم</b> · <b>${fmtDur(info.duration)}</b></span><span>بعد: <b>${r.after.fps || '—'} فريم</b> · <b>${fmtDur(r.after.duration)}</b>${r.smoothDiv ? ` (المدة الظاهرة ×${r.smoothDiv})` : ''}</span>`
        : `<span>Before: <b>${info.fps || '—'} fps</b> · <b>${fmtDur(info.duration)}</b></span><span>After: <b>${r.after.fps || '—'} fps</b> · <b>${fmtDur(r.after.duration)}</b>${r.smoothDiv ? ` (shown length ×${r.smoothDiv})` : ''}</span>`;
      url = URL.createObjectURL(out);
      const dl = $('#dl'); dl.href = url; dl.download = name;
      // on a phone a Prism file only plays once TikTok's servers have it: it goes to Files (a download does that on
      // iPhone and Android) and up through TikTok's website — never through Photos or the TikTok app
      const liftOnPhone = method !== 'clean';
      const sh = $('#share');
      const canShare = !!shareableFile(out, name);
      dl.hidden = false; dl.textContent = liftOnPhone ? 'Save to Files' : 'Download';
      $('#phone-note').hidden = !liftOnPhone;
      if (liftOnPhone) {
        // one card on phones: save actions first, the steps under them, and no engine log.
        // iOS: the share sheet is the reliable way out (choose Save to Files there — Photos shrinks it),
        // with the plain download under it. Android: direct download first, share under it.
        const actions = $('.pd-actions');
        dl.textContent = device === 'ios' ? '1 · Save to Files' : '1 · Save the video';
        dl.className = 'btn pd-btn ' + (device === 'ios' ? 'btn-ghost' : 'btn-accent');
        actions.prepend(dl);
        if (canShare) {
          sh.hidden = false;
          sh.textContent = device === 'ios' ? '1 · Share / Save' : 'Share';
          sh.className = 'btn pd-btn ' + (device === 'ios' ? 'btn-accent' : 'btn-ghost');
          sh.onclick = async () => { if (!(await shareVideo(out, name))) dl.click(); };
          if (device === 'ios') actions.prepend(sh); else dl.after(sh);
        }
        $('#pd-file').textContent = `${name} · ${fmtBytes(out.size)}`;
        $('#term').hidden = true;
        setTimeout(() => $('#phone-note').scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
      } else {
        dl.className = IOS && canShare ? 'btn btn-ghost' : 'btn btn-accent';
        if (canShare) {
          sh.hidden = false;
          sh.textContent = IOS ? (method === 'clean' ? 'Save to Photos' : 'Share / Save') : 'Share';
          sh.className = 'btn ' + (IOS ? 'btn-accent' : 'btn-ghost');
          sh.onclick = async () => { if (!(await shareVideo(out, name))) dl.click(); };
        }
      }
      const id = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
      $('#go').hidden = true;
      // storing a copy can take a while on a phone: never block the save buttons on it
      Recent.add({ id, name, size: out.size, ts: Date.now(), blob: out, res: info.width ? `${info.width}×${info.height}` : '', fps: info.fps }).then(paintRecent);
      // the upload itself happens on TikTok Studio's own page — that is what keeps the quality;
      // never the TikTok app and never an API post. On phones the Studio button sits in the card above.
      const tt = $('#to-tt'); tt.hidden = liftOnPhone || method === 'clean';
    } catch (e) {
      if (lock) { lock.release().catch(() => {}); lock = null; }
      Promise.resolve(Account.refund(cost, job)).catch(() => {});
      report('process-error', e.message, Object.assign(fileFacts(file, info), { code: e.code, method, at: $('#step').textContent, pct: $('#pct').textContent }));
      step('Failed — credits refunded', 0); term(plain(e), 'acc'); toast(plain(e), 5000); $('#go').disabled = false;
    }
  }

  async function paintRecent() {
    const list = await Recent.list(), box = $('#recent');
    if (!list.length) { box.innerHTML = '<div class="empty">Nothing here yet.</div>'; return; }
    box.innerHTML = list.map((r) => `<div class="recent-item" data-id="${r.id}"><div class="th"></div><div style="min-width:0"><div class="nm">${esc(r.name)}</div><div class="sub">${fmtBytes(r.size)}${r.res ? ' · ' + r.res : ''} · ${ago(r.ts)}</div></div>
      <div class="act"><button class="btn btn-sm btn-ghost" data-act="dl">Save</button><button class="btn btn-sm btn-ghost" data-act="rm" aria-label="Remove">✕</button></div></div>`).join('');
    box.onclick = async (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = b.closest('[data-id]').dataset.id, rec = list.find((x) => x.id === id);
      if (b.dataset.act === 'rm') { await Recent.remove(id); paintRecent(); }
      if (b.dataset.act === 'dl') {
        b.disabled = true;
        const full = await Recent.get(id);
        b.disabled = false;
        if (!full || !full.blob) return toast(AR() ? 'هالملف ما عاد محفوظ على الجهاز.' : 'That file is no longer stored on this device.');
        await saveVideo(full.blob, full.name);
      }
    };
  }
  paintRecent();
})();
