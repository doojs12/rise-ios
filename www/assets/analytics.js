/* Rise — analyzer page */
(function () {
  'use strict';
  const { $, $$, esc, C, toast, fmtBytes } = window.Raise;

  $('#mode').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#mode button').forEach((x) => x.classList.toggle('on', x === b));
    $$('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== b.dataset.m));
  });

  const kv = (pairs) => pairs.map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`).join('');
  const n = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US'));
  let caption = '';

  const mb = (b) => (b ? (b / 1048576).toFixed(1) + ' MB' : '');
  let current = null;
  const name = (f) => `rise-${current && current.author && current.author.id ? current.author.id + '-' : ''}${current ? current.id : 'tiktok'}-${f.key === 'hd' ? 'full-quality' : 'h264'}.mp4`;
  const dlIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/></svg>';

  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = $('#u').value.trim();
    if (!/tiktok\.com\//i.test(url)) return toast('Paste a tiktok.com video link.');
    $('#msg').textContent = 'Fetching video data…'; $('#res').hidden = true; $('#dl').hidden = true;
    try {
      // the server lookup gives the counters and the files; oEmbed is the fallback for the public card
      let d = null;
      if (C.analyzerEndpoint) { try { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000); const r = await fetch(C.analyzerEndpoint + '?url=' + encodeURIComponent(url), { signal: ctl.signal }); clearTimeout(t); const j = await r.json(); if (r.ok && !j.error) d = j; } catch {} }
      if (!d) {
        const r = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(url));
        if (!r.ok) throw new Error();
        const j = await r.json(); if (!j.author_name) throw new Error();
        d = { author: { id: j.author_unique_id || j.author_name }, caption: j.title || '', cover: j.thumbnail_url, stats: null, files: [] };
      }
      caption = d.caption || ''; current = d;
      $('#thumb').style.backgroundImage = d.cover ? `url('${d.cover}')` : '';
      $('#author').textContent = '@' + ((d.author && d.author.id) || 'unknown');
      $('#title').textContent = caption || 'No caption';
      $('#open').href = url;
      const s = d.stats || {};
      const rate = s.views ? (((s.likes || 0) + (s.comments || 0) + (s.shares || 0) + (s.saves || 0)) / s.views * 100).toFixed(2) + '%' : '—';
      $('#eng').innerHTML = kv([['Views', n(s.views)], ['Likes', n(s.likes)], ['Comments', n(s.comments)], ['Shares', n(s.shares)], ['Saves', n(s.saves)], ['Engagement rate', rate]]);
      $('#eng-note').textContent = d.stats ? 'Engagement rate = likes + comments + shares + saves ÷ views.' : 'Engagement numbers are unavailable for this video right now.';
      // quality: what TikTok serves at its best, measured on the file itself, and what that means for the upload
      const top = (d.files || [])[0];
      if (top && top.width) {
        const short = Math.min(top.width, top.height), mbps = top.size && d.duration ? top.size * 8 / d.duration / 1e6 : 0;
        const tier = short >= 2160 ? ['4K', 'Full quality kept', 'good', 'TikTok is serving this video in 4K: the quality you uploaded.']
          : short >= 1440 ? ['2K', 'High quality kept', 'good', 'TikTok is serving this video at 1440p.']
          : short >= 1080 ? ['1080p', 'Full HD', 'warn', 'If you filmed in 4K, TikTok brought it down to 1080p. Optimize the file with Rise before posting.']
          : short >= 720 ? ['720p', 'Compressed by TikTok', 'bad', 'TikTok re-encoded this video to 720p. Optimize the file with Rise before posting to keep full quality.']
          : [short + 'p', 'Low quality', 'bad', 'TikTok is serving this video below HD. Optimize the file with Rise before posting.'];
        $('#q-big').textContent = tier[0];
        $('#q-tag').textContent = tier[1]; $('#q-tag').className = 'q-tag ' + tier[2];
        $('#q-note').textContent = tier[3];
        const m = Math.floor((d.duration || 0) / 60), sec = Math.round((d.duration || 0) % 60);
        $('#q-kv').innerHTML = kv([['Resolution', `${top.width}×${top.height}`], ['Format', top.codec || '—'], ['Frame rate', top.fps ? top.fps + ' fps' : '—'], ['Bitrate', mbps ? mbps.toFixed(2) + ' Mbps' : '—'], ['File size', mb(top.size) || '—'], ['Duration', `${m}:${String(sec).padStart(2, '0')}`]]);
        $('#qual').hidden = false;
      } else $('#qual').hidden = true;
      // downloads: the best file first, then the H.264 copy that opens in any editor
      const files = d.files || [];
      $('#dl-list').innerHTML = files.map((f) => {
        const spec = [f.width && f.height ? `${f.width}×${f.height}` : '', f.codec || '', mb(f.size)].filter(Boolean).join(' · ');
        const best = f.key === 'hd';
        return `<a class="dl-opt${best ? ' best' : ''}" href="${esc(f.url)}" data-name="${esc(name(f))}" target="_blank" rel="noopener noreferrer">
          <span class="dl-ic">${dlIcon}</span>
          <span class="dl-t"><b>${best ? 'Full quality' : 'Most compatible'}</b><small>${esc(spec)}</small></span>
          <span class="dl-why">${best ? 'The highest quality TikTok keeps' : 'Opens in every app and editor'}</span></a>`;
      }).join('');
      $('#dl').hidden = !files.length;
      $('#msg').textContent = ''; $('#res').hidden = false;
    } catch {
      $('#msg').textContent = 'Could not load that video — check the link is public and try again.';
    }
  });
  // the browser fetches the file from TikTok's own servers and saves it here: nothing passes through Rise
  let busy = false;
  $('#dl-list').addEventListener('click', async (e) => {
    const a = e.target.closest('.dl-opt'); if (!a) return;
    e.preventDefault(); if (busy) return; busy = true;
    const why = $('.dl-why', a), was = why.textContent;
    try {
      const r = await fetch(a.href, { referrerPolicy: 'no-referrer' });
      if (!r.ok || !r.body) throw new Error();
      const total = +(r.headers.get('content-length') || 0), reader = r.body.getReader(), parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        parts.push(value); got += value.length;
        why.textContent = total ? Math.round(got / total * 100) + '%' : mb(got);
      }
      const blob = new Blob(parts, { type: 'video/mp4' }), link = document.createElement('a');
      link.href = URL.createObjectURL(blob); link.download = a.dataset.name; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      why.textContent = '✓';
      setTimeout(() => { why.textContent = was; }, 2500);
    } catch {
      // if the browser cannot save it directly, open the file: the visitor saves it from there
      why.textContent = was; window.open(a.href, '_blank', 'noopener');
    } finally { busy = false; }
  });
  $('#copy').addEventListener('click', () => navigator.clipboard.writeText(caption).then(() => toast('Caption copied'), () => toast('Copy failed')));

  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => e.dataTransfer.files[0] && inspect(e.dataTransfer.files[0]));
  $('#lf').addEventListener('change', (e) => e.target.files[0] && inspect(e.target.files[0]));
  async function inspect(f) {
    $('#lres').hidden = false; $('#lname').textContent = f.name;
    try {
      const i = await RaiseEngine.analyse(f);
      const m = Math.floor(i.duration / 60), s = Math.round(i.duration % 60);
      $('#lkv').innerHTML = kv([['Resolution', i.width ? `${i.width}×${i.height}` : '—'], ['Frame rate', i.fps ? i.fps + (i.vfr ? ' (variable)' : ' (constant)') : '—'], ['Video codec', i.videoCodec], ['Audio', i.audioCodec], ['Duration', `${m}:${String(s).padStart(2, '0')}`], ['File size', fmtBytes(i.size)], ['Bitrate', i.bitrate ? (i.bitrate / 1e6).toFixed(1) + ' Mbps' : '—'], ['Container', i.isMov ? 'QuickTime MOV' : 'MP4 · ' + i.brand.trim()], ['Fast start', i.fastStart ? 'Yes' : 'No'], ['TikTok patch', i.patch === 'frames' ? 'Prism 3.0' : i.patch === 'lift4' ? 'Prism 4.0' : i.patch === 'timecode' ? 'Prism 3.5' : 'None'], ['Cost', RaiseEngine.cost(i) + ' credits']]);
      const L = { good: 'Ready to post', warn: 'Check export', bad: 'Problem' };
      $('#lhealth').className = 'pill ' + i.health.score; $('#lhealth').textContent = L[i.health.score];
      $('#lissues').innerHTML = i.health.issues.map((x) => `<li class="${x.level}">${esc(x.text)}</li>`).join('');
    } catch (err) { $('#lkv').innerHTML = ''; $('#lissues').innerHTML = `<li class="bad">${esc(err.message)}</li>`; $('#lhealth').className = 'pill bad'; $('#lhealth').textContent = 'Unsupported'; }
  }

  // a link handed over from another page (the optimizer's "check a posted video" box) is checked straight away
  const handed = new URLSearchParams(location.search).get('url');
  if (handed) { $('#u').value = handed; $('#f').requestSubmit(); }
})();
