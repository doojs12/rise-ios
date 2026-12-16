/* Rise — Prism Studio page: open a video, tune the picture with a live before/after, render it at top quality and
   (by default) mark it with Prism 3.5 for TikTok. Everything runs on the device: assets/studio.js draws the
   picture, RiseConvert.studio saves it, RiseEngine.patch adds the Prism. */
(function () {
  'use strict';
  const { $, $$, C, Account, Recent, toast, openModal, fmtBytes, report, IOS, PHONE, shareableFile, shareVideo } = window.Raise;
  const E = window.RaiseEngine, RC = window.RiseConvert, RS = window.RiseStudio;
  const AR = () => document.documentElement.lang === 'ar';
  let file = null, info = null, out = null, url = null, loadSeq = 0;
  $('#maxsize').textContent = fmtBytes(C.maxFileBytes);

  /* settings — remembered on this device */
  const DEFAULT = { look: 'natural', color: 50, detail: 30, denoise: 15, blur: 0, size: 0 };
  let ui = Object.assign({}, DEFAULT), prism = true;
  try { const v = JSON.parse(localStorage.getItem('rise.studio2') || 'null'); if (v) { ui = Object.assign(ui, v.ui); prism = v.prism !== false; } } catch {}
  const save = () => { try { localStorage.setItem('rise.studio2', JSON.stringify({ ui, prism })); } catch {} };
  const KEYS = ['color', 'detail', 'denoise', 'blur'];
  const able = () => RC && RS && RC.supported() && RS.supported();
  // say it up front, not after picking a file: no WebCodecs/WebGL2 here means Studio can't run,
  // but the Optimizer (header only) always works — send people there instead of a dead page
  function paintSupport() {
    if (able()) return;
    const missing = !RC || !RC.supported() ? (AR() ? 'متصفحك ما يدعم معالجة الفيديو (WebCodecs)' : 'this browser has no WebCodecs video processing')
      : (AR() ? 'متصفحك ما يدعم رسم الصورة (WebGL2)' : 'this browser has no WebGL2 picture rendering');
    const box = $('#st-off');
    box.hidden = false;
    box.innerHTML = (AR()
      ? `Prism Studio ما يشتغل هنا: ${missing}. جرّب Safari على آيفون محدّث أو Chrome على أندرويد/كمبيوتر — أو حسّن مقطعك من <a href="optimizer.html"><b>المحسّن</b></a>، يشتغل على كل جهاز ويحافظ على الجودة لرفع TikTok Studio.`
      : `Prism Studio can't run here: ${missing}. Try Safari on an updated iPhone or Chrome on Android/a computer — or prepare your video with the <a href="optimizer.html"><b>Optimizer</b></a>, which works on every device and keeps the quality for a TikTok Studio upload.`);
    $('#go').disabled = true;
  }

  // the sizes above the video's own; others are hidden
  function sizesFor(i) { const s = Math.min(i.width || 0, i.height || 0); return [1080, 1440, 2160].filter((v) => v > s * 1.05); }
  function paintControls() {
    $$('#st-look button').forEach((b) => b.classList.toggle('on', b.dataset.look === ui.look));
    KEYS.forEach((k) => { $('#st-' + k).value = ui[k]; $(`#st-${k}-v`).textContent = ui[k]; });
    const ups = info ? sizesFor(info) : [1080, 1440, 2160];
    if (ui.size && !ups.includes(ui.size)) ui.size = 0;
    $$('#st-size button').forEach((b) => { const v = +b.dataset.size; b.hidden = v > 0 && !ups.includes(v); b.classList.toggle('on', v === ui.size); });
    $('#size-note').textContent = !info ? '' : ui.size
      ? (AR() ? `يكبّر من ${info.width}×${info.height} على كرت الشاشة، ويرجّع الحدّة للحواف.` : `Scaled up from ${info.width}×${info.height} on the graphics chip, with the edges sharpened back.`)
      : (ups.length ? (AR() ? 'نفس دقة مقطعك.' : 'Your video’s own size.') : (AR() ? 'مقطعك بأعلى دقة أصلاً.' : 'Your video is already at the top size.'));
    $('#st-prism').checked = prism;
  }

  /* live preview — the real renderer on a short run of frames, so what you see is what gets saved */
  let frames = null, fx = null, fxKey = '', queued = false, loading = 0;
  function show(canvas, src, w, h, rot) {
    const turned = rot === 90 || rot === 270, dw = turned ? h : w, dh = turned ? w : h;
    const scale = Math.min(1, 1400 / Math.max(dw, dh));
    canvas.width = Math.round(dw * scale); canvas.height = Math.round(dh * scale);
    const x = canvas.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.save(); x.translate(canvas.width / 2, canvas.height / 2); x.rotate(rot * Math.PI / 180); x.scale(scale, scale);
    x.drawImage(src, -w / 2, -h / 2, w, h); x.restore();
  }
  // the preview renders at the source size (an upscale is judged by the effects, the export does the real size)
  function render() {
    queued = false;
    if (!frames) return;
    const { list, width, height, rotation } = frames, rot = [90, 180, 270].includes(rotation) ? rotation : 0;
    const key = width + 'x' + height;
    if (!fx || fxKey !== key) { fx = RS.create(width, height); fxKey = key; }
    fx.reset();
    const st = RS.settings(ui, info.fps || 60);
    list.forEach((f) => fx.draw(f, st));
    show($('#st-after'), fx.canvas, width, height, rot);
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(render); } };
  function drop() { if (frames) frames.list.forEach((f) => f.close()); frames = null; }
  async function loadPreview() {
    if (!file || !info || !able()) return;
    const f = file, n = ++loading, at = (+$('#sx-at').value / 100) * Math.max(0.5, info.duration || 1);
    $('#st-wait').hidden = false;
    try {
      const got = await RC.framesAt(f, at, 6);
      if (f !== file || n !== loading) { got.frames.forEach((x) => x.close()); return; }
      const tr = got.frames[0].colorSpace && got.frames[0].colorSpace.transfer;
      if (tr === 'pq' || tr === 'hlg') { got.frames.forEach((x) => x.close()); info.hdr = true; hdrOff(); return; }
      drop();
      frames = { list: got.frames, width: got.width, height: got.height, rotation: got.rotation };
      const last = got.frames[got.frames.length - 1], rot = [90, 180, 270].includes(got.rotation) ? got.rotation : 0;
      show($('#st-before'), last, got.width, got.height, rot);
      render();
    } catch {
      $('#st-off').hidden = false; $('#st-off').textContent = AR() ? 'المعاينة ما اشتغلت في هالمتصفح — بس الإخراج يشتغل عادي.' : 'The preview could not be read on this browser — rendering still works.';
    }
    if (n === loading) $('#st-wait').hidden = true;
  }
  function hdrOff() {
    $('#st-wait').hidden = true; $('#go').disabled = true;
    $('#st-off').hidden = false;
    $('#st-off').textContent = AR() ? 'مقطع HDR — Studio ما يشتغل عليه عشان ألوانه تبقى صحيحة. حسّنه من المحسّن بـ Prism 3.5 مثل ما هو.' : 'HDR video — Studio stays off so its colours stay right. Use the Optimizer to send it with Prism 3.5 as it is.';
  }

  /* controls */
  $('#st-look').addEventListener('click', (e) => { const b = e.target.closest('[data-look]'); if (!b) return; ui.look = b.dataset.look; if (!ui.color) ui.color = 50; save(); paintControls(); queue(); });
  KEYS.forEach((k) => $('#st-' + k).addEventListener('input', (e) => { ui[k] = +e.target.value; $(`#st-${k}-v`).textContent = ui[k]; save(); queue(); }));
  $('#st-size').addEventListener('click', (e) => { const b = e.target.closest('[data-size]'); if (!b) return; ui.size = +b.dataset.size; save(); paintControls(); });
  $('#st-prism').addEventListener('change', (e) => { prism = e.target.checked; save(); });
  $('#st-reset').addEventListener('click', () => { ui = Object.assign({}, DEFAULT); save(); paintControls(); queue(); });
  $('#st-split').addEventListener('input', (e) => $('#st-view').style.setProperty('--x', e.target.value + '%'));
  let scrubT = 0;
  $('#sx-at').addEventListener('input', () => { clearTimeout(scrubT); scrubT = setTimeout(loadPreview, 180); });

  /* opening a video */
  const dropEl = $('#drop'), input = $('#file');
  ['dragenter', 'dragover'].forEach((t) => dropEl.addEventListener(t, (e) => { e.preventDefault(); dropEl.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((t) => dropEl.addEventListener(t, (e) => { e.preventDefault(); dropEl.classList.remove('drag'); }));
  dropEl.addEventListener('drop', (e) => e.dataTransfer.files[0] && load(e.dataTransfer.files[0]));
  dropEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => input.files[0] && load(input.files[0]));
  $('#clear').addEventListener('click', reset);

  function reset() {
    drop(); file = info = out = null; if (url) URL.revokeObjectURL(url); url = null; input.value = '';
    $('#work').hidden = true; dropEl.hidden = false; $('#go').disabled = true;
    $('#run').hidden = true; $('#done').hidden = true; $('#st-off').hidden = true; paintSupport();
  }
  async function load(f) {
    const seq = ++loadSeq;
    reset();
    if (/webm|x-matroska|avi/i.test(f.type) || /\.(webm|mkv|avi)$/i.test(f.name)) return toast('This format isn’t supported — export the video as MP4 or MOV.', 4500);
    if (f.size > C.maxFileBytes) return toast(`That file is ${fmtBytes(f.size)} — the limit is ${fmtBytes(C.maxFileBytes)}.`);
    if (!able()) { paintSupport(); $('#st-off').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    // Studio re-encodes every frame: warn (but don't block) when a big file meets a phone's memory
    if (f.size > 300 * 1024 * 1024 && /iPhone|iPad|Android/i.test(navigator.userAgent))
      toast(AR() ? 'ملف كبير على الجوال — الإخراج ممكن ياخذ وقت وذاكرة. خلّ الشاشة شغالة ولا تقفل الصفحة.' : 'Big file for a phone — rendering may take a while and use a lot of memory. Keep this page open and the screen on.', 6000);
    file = f;
    try { const got = await E.analyse(f); if (seq !== loadSeq) return; info = got; }
    catch (e) { if (seq !== loadSeq) return; file = null; return toast((e && e.message) || 'This file could not be read.', 5000); }
    dropEl.hidden = true; $('#work').hidden = false;
    $('#fname').textContent = f.name;
    $('#fmeta').textContent = `${info.width}×${info.height} · ${info.fps ? Math.round(info.fps) + ' fps' : ''} · ${info.videoCodec} · ${fmtBytes(info.size)}`;
    paintControls();
    if (info.hdr) return hdrOff();
    $('#go').disabled = false;
    loadPreview();
  }

  /* render */
  function step(s, p) { $('#step').textContent = s; $('#pct').textContent = p + '%'; $('#bar').style.width = p + '%'; }
  $('#go').addEventListener('click', async () => {
    if (!file || !info) return;
    if (!Account.get()) { openModal('signin'); return toast('Sign in to use Prism Studio.'); }
    if (RS.neutral(ui)) return toast('Turn something up first — with everything at zero your video would come out the same.', 4500);
    if (C.maintenance) return toast(C.maintenanceText || 'Processing is paused for maintenance — try again in a few minutes.', 4000);
    const cost = E.cost(info);
    $('#go').disabled = true;
    let job;
    try { job = await Account.spend(cost, file.size, prism ? 'timecode' : 'clean'); }
    catch (e) { $('#go').disabled = false; return toast(e.message, 4500); }
    if (!job) { $('#go').disabled = false; return toast(`Not enough credits — this video costs ${cost}.`, 4000); }
    $('#run').hidden = false; $('#done').hidden = true;
    let lock = null;
    const grabLock = async () => { try { lock = navigator.wakeLock && await navigator.wakeLock.request('screen'); } catch {} };
    await grabLock();
    const relock = () => { if (!document.hidden && !lock) grabLock(); };
    document.addEventListener('visibilitychange', relock);
    try {
      const s = await RC.studio(file, ui, (t, p) => step(t, Math.round(p * 0.9)));
      const made = new File([s.blob], file.name.replace(/\.\w+$/, '') + '.mp4', { type: 'video/mp4' });
      step(AR() ? 'جاري تجهيز الملف…' : 'Finishing the file…', 92);
      const r = await E.patch(made, { method: prism ? 'timecode' : 'clean', stripMetadata: true, hvc1: true }, () => {});
      out = r.blob;
      step(AR() ? `خلص خلال ${Math.max(1, Math.round((s.ms + r.ms) / 1000))} ثانية` : `Done in ${Math.max(1, Math.round((s.ms + r.ms) / 1000))} s`, 100);
      const name = file.name.replace(/\.(mp4|mov|m4v)$/i, '') + '_studio.mp4';
      url = URL.createObjectURL(out);
      const dl = $('#dl'); dl.href = url; dl.download = name;
      // iOS saves through the share sheet; Android downloads directly (share stays as the second option)
      const sh = $('#share'), canShare = !!shareableFile(out, name);
      sh.hidden = !canShare;
      sh.textContent = IOS ? 'Share / Save' : 'Share';
      sh.className = 'btn btn-block ' + (IOS ? 'btn-accent' : 'btn-ghost');
      dl.className = 'btn btn-block ' + (IOS && canShare ? 'btn-ghost' : 'btn-white');
      sh.onclick = async () => { if (!(await shareVideo(out, name))) dl.click(); };
      $('#done-note').textContent = `${s.width}×${s.height} · ${s.codec} · ${s.mbps} Mbps · ${s.frames}/${s.total} ${AR() ? 'فريم' : 'frames'} · ${fmtBytes(out.size)}`;
      $('#done-steps').hidden = !prism;
      $('#done').hidden = false;
      $('#done').scrollIntoView({ behavior: 'smooth', block: 'center' });
      const id = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
      Recent.add({ id, name, size: out.size, ts: Date.now(), blob: out, res: `${s.width}×${s.height}`, fps: info.fps });
      const tt = $('#to-tt'); tt.hidden = !prism;
      report('done', 'studio', { codec: info.videoCodec, w: info.width, h: info.height, fps: info.fps, mb: Math.round(file.size / 1048576), studio: ui, outMbps: s.mbps, ms: Math.round(s.ms) });
    } catch (e) {
      Promise.resolve(Account.refund(cost, job)).catch(() => {});
      report('process-error', (e && e.message) || 'studio', { codec: info.videoCodec, w: info.width, h: info.height, fps: info.fps, code: e && e.code, from: 'studio' });
      step(AR() ? 'ما زبط — رجّعنا الكريدت' : 'Didn’t work — credits refunded', 0);
      const FRIENDLY = AR() ? {
        unsupported: 'هالمتصفح ما يقدر يعالج الفيديو — جرّب Safari على آيفون محدّث أو Chrome على كمبيوتر.',
        decode: 'هالمتصفح ما يقدر يقرأ صيغة هالمقطع — جرّب Safari على آيفون، أو صدّره H.264.',
        encode: 'هالجهاز ما يقدر يضغط الفيديو بالمتصفح — جرّب المحسّن بدل Studio.',
        empty: 'ما قدرنا نقرأ أي فريم من هالمقطع — صدّره من جديد وجرّب.',
        broken: 'هالملف تالف أو مقصوص — صدّره من جديد.'
      } : {
        unsupported: 'This browser can’t process video — try Safari on an updated iPhone or Chrome on a computer.',
        decode: 'This browser can’t read this video’s format — try Safari on iPhone, or export as H.264.',
        encode: 'This device can’t compress video in the browser — use the Optimizer instead of Studio.',
        empty: 'No frames could be read from this video — export it again and retry.',
        broken: 'This file is damaged or cut short — export it again.'
      };
      toast(FRIENDLY[e && e.code] || (e && e.message) || (AR() ? 'صار خطأ — جرّب مرة ثانية.' : 'Something went wrong — please try again.'), 6000);
    } finally {
      document.removeEventListener('visibilitychange', relock);
      if (lock) lock.release().catch(() => {});
      $('#go').disabled = false;
    }
  });

  paintControls();
  paintSupport();
})();
