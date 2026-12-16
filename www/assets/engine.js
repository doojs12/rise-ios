/* Rise Prism Engine — on-device MP4/MOV container patcher.
   Streams are never decoded or re-encoded: the media data is passed through as
   Blob slices (no copy), and only the container metadata (ftyp + moov) is rebuilt.

   What it does:
   • MOV → MP4 relabel (ftyp brands)          • moov moved before mdat ("fast start")
   • chunk offsets rewritten (stco / co64)     • hev1 → hvc1 sample-entry tag
   • encoder / location metadata stripped     • full technical analysis + health check */
(function () {
  'use strict';

  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf', 'mvex', 'moof', 'traf']);
  const DROP_ON_TOP = new Set(['free', 'skip', 'wide', 'ftyp', 'moov']);
  const STRIP_META = new Set(['udta', 'meta']);

  const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
  const u16 = (b, o) => (b[o] << 8) | b[o + 1];

  function w32(b, o, v) { b[o] = (v >>> 24) & 255; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; }
  function w64(b, o, v) { w32(b, o, Math.floor(v / 4294967296)); w32(b, o + 4, v >>> 0); }

  async function read(blob, start, len) {
    return new Uint8Array(await blob.slice(start, start + len).arrayBuffer());
  }

  /* ── top level scan: only box headers are read ───────────────────────── */
  async function scanTop(file) {
    const boxes = [];
    let pos = 0;
    while (pos + 8 <= file.size) {
      const h = await read(file, pos, 16);
      let size = u32(h, 0);
      const type = fourcc(h, 4);
      let hdr = 8;
      if (size === 1) { size = u64(h, 8); hdr = 16; }
      else if (size === 0) size = file.size - pos;
      if (size < hdr || pos + size > file.size + 8) throw new EngineError('broken', `Damaged file — box "${type}" at byte ${pos} has an impossible size.`);
      boxes.push({ type, start: pos, size: Math.min(size, file.size - pos), hdr });
      pos += size;
    }
    return boxes;
  }

  /* ── moov tree ───────────────────────────────────────────────────────── */
  function parseTree(buf, start, end, depth = 0) {
    const out = [];
    let p = start;
    while (p + 8 <= end) {
      let size = u32(buf, p);
      const type = fourcc(buf, p + 4);
      let hdr = 8;
      if (size === 1) { size = u64(buf, p + 8); hdr = 16; }
      else if (size === 0) size = end - p;
      if (size < hdr || p + size > end) break;
      const node = { type, raw: buf.subarray(p, p + size), hdr };
      if (CONTAINERS.has(type) && depth < 12) node.children = parseTree(buf, p + hdr, p + size, depth + 1);
      out.push(node);
      p += size;
    }
    return out;
  }

  const payload = (n) => n.raw.subarray(n.hdr);
  const child = (n, t) => n && n.children && n.children.find((c) => c.type === t);
  const path = (n, ...ts) => ts.reduce((a, t) => child(a, t), n);

  function serialize(node) {
    if (!node.children) return node.raw;
    const parts = node.children.map(serialize);
    const len = parts.reduce((s, p) => s + p.length, 8);
    const out = new Uint8Array(len);
    w32(out, 0, len);
    for (let i = 0; i < 4; i++) out[4 + i] = node.type.charCodeAt(i);
    let o = 8;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  function box(type, body) {
    const out = new Uint8Array(8 + body.length);
    w32(out, 0, out.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    return out;
  }

  /* ── analysis ────────────────────────────────────────────────────────── */
  function analyseTrack(trak) {
    const t = {};
    if (child(trak, 'tkhd')) t.id = trackId(trak);
    const hdlr = path(trak, 'mdia', 'hdlr');
    t.kind = hdlr ? fourcc(payload(hdlr), 8) : '?';
    const mdhd = path(trak, 'mdia', 'mdhd');
    if (mdhd) {
      const p = payload(mdhd);
      if (p[0] === 1) { t.timescale = u32(p, 20); t.duration = u64(p, 24); }
      else { t.timescale = u32(p, 12); t.duration = u32(p, 16); }
    }
    const tkhd = child(trak, 'tkhd');
    if (tkhd) {
      const p = payload(tkhd);
      t.width = Math.round(u32(p, p.length - 8) / 65536);
      t.height = Math.round(u32(p, p.length - 4) / 65536);
    }
    const stbl = path(trak, 'mdia', 'minf', 'stbl');
    const stsd = child(stbl, 'stsd');
    if (stsd) {
      const p = payload(stsd);
      t.codec = fourcc(p, 12);
      if (t.kind === 'vide' && p.length >= 44) { t.codedWidth = u16(p, 40); t.codedHeight = u16(p, 42); }
      if (t.kind === 'vide') {
        // HDR: the colour box says HLG (18) or PQ (16), or a Dolby Vision box is present (iPhone's default)
        const c = indexOfFourcc(p, 'colr');
        if (c > -1 && fourcc(p, c + 4) === 'nclx') { t.transfer = u16(p, c + 10); t.primaries = u16(p, c + 8); }
        t.hdr = t.transfer === 16 || t.transfer === 18 || indexOfFourcc(p, 'dvcC') > -1 || indexOfFourcc(p, 'dvvC') > -1;
      }
    }
    const stts = child(stbl, 'stts');
    if (stts) {
      const p = payload(stts);
      const n = Math.min(u32(p, 4), Math.max(0, (p.length - 8) >> 3));
      const deltas = new Map();
      let samples = 0;
      t.zeroTail = 0; t.span = 0;
      for (let i = 0; i < n; i++) {
        const c = u32(p, 8 + i * 8), d = u32(p, 12 + i * 8);
        if (d === 0) { t.zeroTail += c; continue; } // Prism 4.0 fillers: listed, but take no time
        samples += c; t.span += c * d;
        deltas.set(d, (deltas.get(d) || 0) + c);
      }
      t.samples = samples;
      let top = 0, topCount = 0;
      deltas.forEach((c, d) => { if (c > topCount) { top = d; topCount = c; } });
      // the last frame often carries an odd delta; anything beyond 3% of samples is real VFR
      t.vfr = t.kind === 'vide' && samples > 2 && (samples - topCount) / samples > 0.03;
      if (t.kind === 'vide' && top && t.timescale) t.fps = t.vfr && t.duration ? samples * t.timescale / t.duration : t.timescale / top;
    }
    const stsz = child(stbl, 'stsz');
    if (stsz) {
      const p = payload(stsz);
      const fixed = u32(p, 4), n = fixed ? u32(p, 8) : Math.min(u32(p, 8), Math.max(0, (p.length - 12) >> 2));
      t.szCount = n;
      t.lastSizes = [];
      for (let i = Math.max(0, n - 4); i < n; i++) t.lastSizes.push(fixed || u32(p, 12 + i * 4));
      let bytes = 0;
      if (fixed) bytes = fixed * n; else for (let i = 0; i < n; i++) bytes += u32(p, 12 + i * 4);
      t.bytes = bytes;
    }
    if (t.timescale && t.duration && t.bytes) t.bitrate = t.bytes * 8 / (t.duration / t.timescale);
    return t;
  }

  const CODEC_NAMES = { avc1: 'H.264', avc3: 'H.264', hvc1: 'HEVC', hev1: 'HEVC', av01: 'AV1', vp09: 'VP9', mp4a: 'AAC', ac_3: 'AC-3', 'ac-3': 'AC-3', 'ec-3': 'E-AC-3', Opus: 'Opus', lpcm: 'PCM', sowt: 'PCM', twos: 'PCM', apcn: 'ProRes', apch: 'ProRes', apcs: 'ProRes', ap4h: 'ProRes' };

  function summarise(file, top, moov, ftyp) {
    const tracks = (moov.children || []).filter((c) => c.type === 'trak').map(analyseTrack);
    const video = tracks.find((t) => t.kind === 'vide');
    const audio = tracks.find((t) => t.kind === 'soun');
    const mvhd = child(moov, 'mvhd');
    let duration = 0, tiktokMode = false;
    if (mvhd) {
      const p = payload(mvhd);
      duration = p[0] === 1 ? u64(p, 24) / u32(p, 20) : u32(p, 16) / u32(p, 12);
      tiktokMode = p[0] === 1 && u32(p, 24) === 0xFFFFFFFF && u32(p, 28) === 0xFFFFFFFF;
    }
    // a patched movie header no longer holds the real length — use the longest track instead
    if (tiktokMode || !duration) duration = Math.max(0, ...tracks.map((t) => (t.timescale ? (t.duration || 0) / t.timescale : 0)));
    const mdatIdx = top.findIndex((b) => b.type === 'mdat');
    const moovIdx = top.findIndex((b) => b.type === 'moov');
    const info = {
      name: file.name, size: file.size,
      brand: ftyp ? fourcc(ftyp, 8) : '—',
      isMov: ftyp ? fourcc(ftyp, 8) === 'qt  ' : /\.mov$/i.test(file.name),
      fragmented: !!child(moov, 'mvex') || top.some((b) => b.type === 'moof'),
      fastStart: moovIdx > -1 && (mdatIdx === -1 || moovIdx < mdatIdx),
      duration, tracks, video, audio,
      width: video ? video.width || video.codedWidth : 0,
      height: video ? video.height || video.codedHeight : 0,
      fps: video && video.fps ? Math.round(video.fps * 100) / 100 : 0,
      vfr: !!(video && video.vfr),
      hdr: !!(video && video.hdr),
      videoCodec: video ? (CODEC_NAMES[video.codec] || video.codec) : '—',
      converted: !!(video && video.codec === 'avc1' && tracks.some((t) => t.kind === 'meta' && t.codec === 'mebx')),
      audioCodec: audio ? (CODEC_NAMES[audio.codec] || audio.codec) : 'none',
      bitrate: duration ? file.size * 8 / duration : 0,
      hasMeta: (moov.children || []).some((c) => STRIP_META.has(c.type)),
      tiktokMode,
      // which TikTok method (if any) this file already carries
      patch: tiktokMode ? 'timecode' : video && video.timescale && duration && (video.span || 0) / video.timescale > duration * 1.5 ? 'smooth' : audio && audio.szCount >= 8 && audio.lastSizes && audio.lastSizes.length === 4 && audio.lastSizes.every((z) => z === 15) ? 'hdq' : video && video.szCount - video.samples >= 9112 ? (video.zeroTail >= 9112 ? 'lift4' : 'frames') : null
    };
    info.health = health(info);
    return info;
  }

  // each problem: a short name for the badge, then what it means and what to do, in plain words
  function health(i) {
    const issues = [];
    if (!i.video) issues.push({ level: 'bad', code: 'novideo', label: 'No video', text: 'This file has no picture in it. Pick the exported video, not a sound file.' });
    if (i.video && !['H.264', 'HEVC'].includes(i.videoCodec)) issues.push({ level: 'bad', code: 'codec', label: 'Unusual format', text: `This video is saved as ${i.videoCodec}, which TikTok may not keep well. Export it again as MP4 (H.264 or HEVC).` });
    // an iPhone camera file (it has Apple's mebx metadata tracks) that is H.264: the camera records HEVC, so the
    // iPhone converted it on the way out of Photos — smaller, lower frame rate, quality already lost
    if (i.converted) issues.push({ level: 'bad', code: 'converted', label: 'Shrunk by iPhone', text: 'The iPhone converted this video when you picked it from Photos, so it lost quality and frame rate before reaching Rise. For full quality: in Photos tap Share → Save to Files, then pick it here with Browse → Files.' });
    if (i.vfr) issues.push({ level: 'warn', code: 'vfr', label: 'Uneven frame rate', text: 'The frames don’t come at a steady pace (normal for phone recordings and some editors), which can look like stutter on TikTok. Export at a constant 60 fps from your editor to fix it.' });
    if (i.video && !i.audio) issues.push({ level: 'info', code: 'noaudio', label: 'No sound', text: 'This clip has no sound. The HD quality method works best when the clip has sound (AAC) — without it, Rise uses the Prism 3.5 method instead. Export with any sound, even quiet, for the HD method.' });
    if (i.audio && !['AAC'].includes(i.audioCodec)) issues.push({ level: 'warn', code: 'audio', label: 'Unusual sound format', text: `The sound is saved as ${i.audioCodec}, and some uploads lose the sound with it. Export with AAC audio to be safe.` });
    if (i.fragmented && i.fragError) issues.push({ level: 'bad', code: 'frag', label: 'Saved in pieces', text: 'This file was saved in pieces (fragmented MP4) and Rise could not rebuild it, so Prism cannot be applied and quality would not be kept. Export it again from your editor as a normal MP4.' });
    else if (i.fragmented) issues.push({ level: 'info', code: 'frag', label: 'Saved in pieces', text: 'This file was saved in pieces (fragmented MP4, like downloads and live recordings). Rise rebuilds it into a normal MP4 first, then applies Prism — nothing is re-encoded.' });
    // the bitrate the export was saved at, against what its size needs: too low and the detail is gone before TikTok
    // (the Prism keeps the file as it is, it can't add detail back); too high and viewers' phones stutter streaming it
    if (i.video && i.bitrate && i.width && ['H.264', 'HEVC'].includes(i.videoCodec)) {
      const s = Math.min(i.width, i.height), k = i.videoCodec === 'HEVC' ? 0.6 : 1, f = i.fps > 75 ? 1.5 : 1;
      const [lo, rec, hi] = (s <= 720 ? [5, 10, 25] : s <= 1080 ? [8, 20, 40] : s <= 1440 ? [14, 30, 60] : [25, 45, 100]).map((v, n) => Math.round(v * (n === 2 && k < 1 ? 0.7 : k) * f));
      const m = Math.round(i.bitrate / 1e6);
      if (m < lo) issues.push({ level: 'warn', code: 'lowrate', label: 'Low bitrate', text: `Exported at only ${m} Mbps, so detail is already lost before TikTok — Rise keeps your file as it is and can't add it back. Export again at ${rec} Mbps or more.` });
      else if (m > hi) issues.push({ level: 'info', code: 'heavy', label: 'Very heavy file', text: `At ${m} Mbps TikTok keeps it, but many phones will stutter playing it. Export at about ${rec} Mbps for the same sharpness, smooth for everyone.` });
    }
    if (i.fps && i.fps < 50) issues.push({ level: 'info', code: 'fps', label: 'Low frame rate', text: `${Math.round(i.fps)} fps is fine, but 60 fps looks smoother on TikTok. Export at 60 if your editor allows.` });
    const score = issues.some((x) => x.level === 'bad') ? 'bad' : issues.some((x) => x.level === 'warn') ? 'warn' : 'good';
    return { score, issues };
  }

  /* ── patch ───────────────────────────────────────────────────────────── */
  function newFtyp(info) {
    const brands = ['isom', 'iso2'];
    if (info.videoCodec === 'H.264') brands.push('avc1');
    brands.push('mp41');
    const body = new Uint8Array(8 + brands.length * 4);
    for (let i = 0; i < 4; i++) body[i] = 'isom'.charCodeAt(i);
    w32(body, 4, 512);
    brands.forEach((b, k) => { for (let i = 0; i < 4; i++) body[8 + k * 4 + i] = b.charCodeAt(i); });
    return box('ftyp', body);
  }

  function chunkTables(moov) {
    const out = [];
    (moov.children || []).filter((c) => c.type === 'trak').forEach((trak) => {
      const stbl = path(trak, 'mdia', 'minf', 'stbl');
      if (!stbl) return;
      stbl.children.forEach((c, idx) => {
        if (c.type !== 'stco' && c.type !== 'co64') return;
        const p = payload(c), n = Math.min(u32(p, 4), Math.max(0, (p.length - 8) / (c.type === 'stco' ? 4 : 8) | 0)), offs = new Array(n);
        for (let i = 0; i < n; i++) offs[i] = c.type === 'stco' ? u32(p, 8 + i * 4) : u64(p, 8 + i * 8);
        out.push({ stbl, idx, offs, wide: c.type === 'co64' });
      });
    });
    return out;
  }

  function writeChunkTable(t, offs) {
    const n = offs.length, w = t.wide ? 8 : 4;
    const body = new Uint8Array(8 + n * w);
    w32(body, 4, n);
    for (let i = 0; i < n; i++) t.wide ? w64(body, 8 + i * 8, offs[i]) : w32(body, 8 + i * 4, offs[i]);
    t.stbl.children[t.idx] = { type: t.wide ? 'co64' : 'stco', raw: box(t.wide ? 'co64' : 'stco', body), hdr: 8 };
  }

  function relabelHev1(moov) {
    let changed = false;
    (moov.children || []).filter((c) => c.type === 'trak').forEach((trak) => {
      const stsd = path(trak, 'mdia', 'minf', 'stbl', 'stsd');
      if (!stsd) return;
      const p = payload(stsd);
      // hvcC must be present so parameter sets live out-of-band, which hvc1 requires
      if (fourcc(p, 12) === 'hev1' && indexOfFourcc(p, 'hvcC') > -1) {
        const copy = stsd.raw.slice();
        const q = copy.subarray(stsd.hdr);
        q[12] = 0x68; q[13] = 0x76; q[14] = 0x63; q[15] = 0x31; // "hvc1"
        stsd.raw = copy;
        changed = true;
      }
    });
    return changed;
  }

  function indexOfFourcc(b, s) {
    const c = [0, 1, 2, 3].map((i) => s.charCodeAt(i));
    for (let i = 0; i + 4 <= b.length; i++) if (b[i] === c[0] && b[i + 1] === c[1] && b[i + 2] === c[2] && b[i + 3] === c[3]) return i;
    return -1;
  }

  /* TikTok mode: movie header upgraded to version 1 with the duration set to all-ones.
     TikTok's ingest estimates bitrate from this duration; with it maxed the file reads as
     already-light and is not crushed. Track durations (mdhd/tkhd) and timing (stts) are kept,
     so players still use the real length. */
  function maxMovieDuration(moov) {
    const mvhd = child(moov, 'mvhd');
    if (!mvhd) return false;
    const p = payload(mvhd);
    const v1 = p[0] === 1;
    const created = v1 ? p.subarray(4, 12) : [0, 0, 0, 0, ...p.subarray(4, 8)];
    const modified = v1 ? p.subarray(12, 20) : [0, 0, 0, 0, ...p.subarray(8, 12)];
    const timescale = p.subarray(v1 ? 20 : 12, v1 ? 24 : 16);
    const rest = p.subarray(v1 ? 32 : 20);
    const body = new Uint8Array(32 + rest.length);
    body[0] = 1; body.set(p.subarray(1, 4), 1);
    body.set(created, 4); body.set(modified, 12); body.set(timescale, 20);
    body.fill(0xFF, 24, 32);
    body.set(rest, 32);
    mvhd.raw = box('mvhd', body); mvhd.hdr = 8;
    return true;
  }

  const bytes = (...parts) => {
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const be32 = (v) => { const b = new Uint8Array(4); w32(b, 0, v); return b; };
  const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const zeros = (n) => new Uint8Array(n);
  const leaf = (type, body) => ({ type, raw: box(type, body), hdr: 8 });

  function trackId(trak) { const p = payload(child(trak, 'tkhd')); return u32(p, p[0] === 1 ? 20 : 12); }

  /* TikTok mode, part 2 (mirrors the reference patcher exactly):
     • the video track joins alternate group 1 (the group the audio track already uses)
     • a QuickTime timecode (tmcd) track is added — timescale and frames-per-second = the video
       frame rate, one 4-byte sample (frame 0) — and the video track points to it via tref/tmcd
     The tmcd sample's chunk offset is filled in once the final layout is known. */
  // opts (phone experiments): keepGroups leaves the video's alternate group alone, keepMeta leaves udta/meta as it was
  function addTimecode(moov, info, opts = {}) {
    const traks = (moov.children || []).filter((c) => c.type === 'trak');
    const video = traks.find((t) => fourcc(payload(path(t, 'mdia', 'hdlr')), 8) === 'vide');
    if (!video || !info.video || !info.fps) return null;

    // alternate_group lives after layer: v0 payload byte 34, v1 byte 46
    const tkhd = child(video, 'tkhd');
    const tk = tkhd.raw.slice(), tp = tk.subarray(tkhd.hdr);
    const ag = tp[0] === 1 ? 46 : 34;
    if (!opts.keepGroups) { tp[ag] = 0; tp[ag + 1] = 1; tkhd.raw = tk; }

    const mvhdP = payload(child(moov, 'mvhd'));
    const next = u32(mvhdP, mvhdP.length - 4);
    const used = traks.map(trackId);
    const id = next && next !== 0xFFFFFFFF && !used.includes(next) ? next : Math.max(...used) + 1;

    // video → tmcd reference (appended to an existing tref if there is one)
    const ref = leaf('tmcd', be32(id));
    const tref = child(video, 'tref');
    if (tref) tref.children = [...(tref.children || parseTree(tref.raw, tref.hdr, tref.raw.length)), ref];
    else video.children.push({ type: 'tref', children: [ref] });

    // the timecode runs on the video's own clock: video timescale, one video frame per tick
    const fps = Math.round(info.fps);
    const timescale = info.video.timescale;
    const vStts = payload(path(video, 'mdia', 'minf', 'stbl', 'stts'));
    const delta = u32(vStts, 12); // first entry's sample delta, as the reference does
    const stco = leaf('stco', bytes(zeros(4), be32(1), be32(0)));

    const matrix = bytes(be32(0x10000), zeros(12), be32(0x10000), zeros(12), be32(0x40000000));
    const tkhdBody = bytes(be32(3), zeros(8), be32(id), zeros(4), zeros(4), zeros(8), zeros(8), matrix, zeros(8));
    const tmcdEntry = box('tmcd', bytes(zeros(6), Uint8Array.of(0, 1), zeros(4), zeros(4), be32(timescale), be32(delta), Uint8Array.of(fps, 0)));
    const trak = {
      type: 'trak', children: [
        leaf('tkhd', tkhdBody),
        { type: 'mdia', children: [
          leaf('mdhd', bytes(zeros(12), be32(timescale), zeros(4), Uint8Array.of(0x55, 0xc4, 0, 0))),
          leaf('hdlr', bytes(zeros(8), ascii('tmcd'), zeros(13))),
          { type: 'minf', children: [
            { type: 'gmhd', children: [leaf('gmin', zeros(16)), leaf('text', zeros(0))] },
            { type: 'dinf', children: [leaf('dref', bytes(zeros(4), be32(1), box('url ', be32(1))))] },
            { type: 'stbl', children: [
              leaf('stsd', bytes(zeros(4), be32(1), tmcdEntry)),
              leaf('stts', bytes(zeros(4), be32(1), be32(1), be32(delta))),
              leaf('stsc', bytes(zeros(4), be32(1), be32(1), be32(1), be32(1))),
              leaf('stsz', bytes(zeros(4), be32(4), be32(1), be32(4))), // fixed size 4 plus a 1-entry table, as the reference writes it
              stco
            ] }
          ] }
        ] }
      ]
    };
    moov.children.push(trak);

    // the reference writes moov/udta/meta's version+flags as the box's payload length; kept for byte parity
    // (udta is kept as raw bytes because QuickTime udta may end in a non-box terminator)
    const udta = opts.keepMeta ? null : child(moov, 'udta');
    if (udta) {
      const u = udta.raw.slice();
      const meta = parseTree(u, udta.hdr, u.length).find((c) => c.type === 'meta');
      if (meta) { const at = meta.raw.byteOffset - u.byteOffset + meta.hdr; w32(u, at, meta.raw.length - meta.hdr); udta.raw = u; }
    }
    return { stco, fps };
  }

  /* Frame method (mirrors the reference 3.0 patcher exactly):
     • 9112 extra 8-byte samples are listed in the video sample tables, each in its own chunk,
       all pointing at one empty frame (length 4, NAL bytes 0) appended to the end of mdat
     • stts still covers only the real frames; the last real frame's delta becomes 1
     • a 16-unit empty edit is put in front of the video's edit list
     • every track's language becomes "eng"
     Players time the video from stts, so playback is unchanged. */
  const PAD_FRAMES = 9112, PAD_SAMPLE = Uint8Array.of(0, 0, 0, 4, 0, 0, 0, 0), EMPTY_EDIT = 16, LANG_ENG = 0x15c7;
  // An HEVC-specific filler (02 01 slice headers that fail to decode) was tried on 2026-10-25: TikTok served the
  // 4K upload at 540p "lower" from the start — worse than doing nothing. Every codec gets the same filler again.
  const ENCODER_NAME = 'Rise-v1.0', HANDLER_NAME = 'rise-coded';

  function setFullBox(node, type, body) { node.raw = box(type, body); node.hdr = 8; }

  /* Prism 4.0 = Prism 3.0's fillers, with timing tables a phone can read. In 3.0 the fillers are in the size
     table but not the timing table, and the iPhone's player rejects the whole video track over that mismatch
     (sound only). 4.0 also lists the fillers in the timing table at zero duration, after the last real frame:
     same fillers, same bytes, same length — the tables just agree. */
  function padFrames(moov, opts = {}) {
    const traks = (moov.children || []).filter((c) => c.type === 'trak');
    const video = traks.find((t) => fourcc(payload(path(t, 'mdia', 'hdlr')), 8) === 'vide');
    if (!video) return null;
    const stbl = path(video, 'mdia', 'minf', 'stbl');

    // stsz: real sizes (expanding a fixed-size table) + fillers
    const sz = child(stbl, 'stsz'), sp = payload(sz), fixed = u32(sp, 4), n = u32(sp, 8);
    const szBody = new Uint8Array(12 + (n + PAD_FRAMES) * 4);
    w32(szBody, 8, n + PAD_FRAMES);
    for (let i = 0; i < n; i++) w32(szBody, 12 + i * 4, fixed || u32(sp, 12 + i * 4));
    for (let i = n; i < n + PAD_FRAMES; i++) w32(szBody, 12 + i * 4, PAD_SAMPLE.length);
    setFullBox(sz, 'stsz', szBody);

    // stsc: from the first filler chunk on, one sample per chunk
    const co = child(stbl, 'stco') || child(stbl, 'co64');
    const chunks = u32(payload(co), 4);
    const sc = child(stbl, 'stsc'), cp = payload(sc), m = u32(cp, 4);
    const sdi = m ? u32(cp, 8 + (m - 1) * 12 + 8) : 1;
    setFullBox(sc, 'stsc', bytes(zeros(4), be32(m + 1), cp.subarray(8, 8 + m * 12), be32(chunks + 1), be32(1), be32(sdi)));

    // stts: last real frame lasts one tick
    const st = child(stbl, 'stts'), tp = payload(st), k = u32(tp, 4);
    const runs = []; for (let i = 0; i < k; i++) runs.push([u32(tp, 8 + i * 8), u32(tp, 12 + i * 8)]);
    const last = runs[runs.length - 1];
    if (last && last[0] > 1) { last[0]--; runs.push([1, 1]); } else if (last) last[1] = 1;
    if (opts.consistent) runs.push([PAD_FRAMES, 0]);
    setFullBox(st, 'stts', bytes(zeros(4), be32(runs.length), ...runs.map(([c, d]) => bytes(be32(c), be32(d)))));

    // edit list: empty edit first
    const mvhdP = payload(child(moov, 'mvhd'));
    const movieDur = mvhdP[0] === 1 ? u64(mvhdP, 24) : u32(mvhdP, 16);
    let edts = child(video, 'edts');
    let entries = [], v1 = false;
    const elst = edts && child(edts, 'elst');
    if (elst) {
      const ep = payload(elst); v1 = ep[0] === 1; const cnt = u32(ep, 4), w = v1 ? 20 : 12;
      for (let i = 0; i < cnt; i++) entries.push(ep.subarray(8 + i * w, 8 + (i + 1) * w));
    } else {
      entries.push(bytes(be32(movieDur), be32(0), be32(0x10000)));
    }
    const empty = v1 ? bytes(zeros(4), be32(EMPTY_EDIT), Uint8Array.of(255, 255, 255, 255, 255, 255, 255, 255), be32(0x10000))
      : bytes(be32(EMPTY_EDIT), Uint8Array.of(255, 255, 255, 255), be32(0x10000));
    const elstNode = { type: 'elst', raw: null, hdr: 8 };
    setFullBox(elstNode, 'elst', bytes(Uint8Array.of(v1 ? 1 : 0, 0, 0, 0), be32(entries.length + 1), empty, ...entries));
    if (edts) edts.children = edts.children.map((c) => (c.type === 'elst' ? elstNode : c));
    else { edts = { type: 'edts', children: [elstNode] }; video.children.splice(1, 0, edts); }

    // language "eng" on every track (mdhd v0 byte 20, v1 byte 32)
    traks.forEach((t) => {
      const md = path(t, 'mdia', 'mdhd'); if (!md) return;
      const r = md.raw.slice(), p = r.subarray(md.hdr), at = p[0] === 1 ? 32 : 20;
      p[at] = LANG_ENG >> 8; p[at + 1] = LANG_ENG & 255; md.raw = r;
    });

    // audio edit lists start at media time 0 (the AAC priming offset is dropped)
    traks.filter((t) => fourcc(payload(path(t, 'mdia', 'hdlr')), 8) === 'soun').forEach((t) => {
      const el = path(t, 'edts', 'elst'); if (!el) return;
      const r = el.raw.slice(), p = r.subarray(el.hdr), a1 = p[0] === 1, w = a1 ? 20 : 12;
      for (let i = 0, cnt = u32(p, 4); i < cnt; i++) {
        const mt = 8 + i * w + (a1 ? 8 : 4);
        const isEmpty = a1 ? u32(p, mt) === 0xFFFFFFFF && u32(p, mt + 4) === 0xFFFFFFFF : u32(p, mt) === 0xFFFFFFFF;
        if (!isEmpty) p.fill(0, mt, mt + (a1 ? 8 : 4));
      }
      el.raw = r;
    });

    // encoder name in the video sample entry (32-byte Pascal string at entry byte 50) and handler names
    const stsd = child(stbl, 'stsd'), sr = stsd.raw.slice(), sd = sr.subarray(stsd.hdr);
    const name = ascii(ENCODER_NAME).subarray(0, 31);
    sd.fill(0, 8 + 50, 8 + 82); sd[8 + 50] = name.length; sd.set(name, 8 + 51);
    stsd.raw = sr;
    traks.forEach((t) => {
      const h = path(t, 'mdia', 'hdlr'); if (!h) return;
      const hp = payload(h);
      setFullBox(h, 'hdlr', bytes(hp.subarray(0, 24), ascii(HANDLER_NAME), zeros(1)));
    });

    return { stbl, realSamples: n };
  }

  /* iPhone videos carry tracks TikTok and most players can't use: Apple spatial audio (apac) beside the
     AAC track, and timed metadata (mebx). Some also list the sound before the picture. Players that take
     the first track then play sound only. Keep the video first and one AAC track after it; the dropped
     tracks' bytes stay in the media data, unreferenced. */
  function tidyTracks(moov) {
    const traks = (moov.children || []).filter((c) => c.type === 'trak');
    const kind = (t) => { const h = path(t, 'mdia', 'hdlr'); return h ? fourcc(payload(h), 8) : '?'; };
    const codec = (t) => { const d = path(t, 'mdia', 'minf', 'stbl', 'stsd'); return d ? fourcc(payload(d), 12) : '?'; };
    const video = traks.find((t) => kind(t) === 'vide');
    if (!video) return { dropped: 0, moved: false };
    const sound = traks.filter((t) => kind(t) === 'soun');
    const aac = sound.find((t) => codec(t) === 'mp4a');
    const drop = new Set(traks.filter((t) => (aac && kind(t) === 'soun' && t !== aac) || kind(t) === 'meta'));
    const keep = [video, ...(aac ? [aac] : sound), ...traks.filter((t) => t !== video && !sound.includes(t) && !drop.has(t))]
      .filter((t, i, a) => !drop.has(t) && a.indexOf(t) === i);
    const moved = traks.indexOf(video) !== 0;
    if (!drop.size && !moved) return { dropped: 0, moved: false };
    let k = 0;
    moov.children = moov.children.filter((c) => !drop.has(c)).map((c) => (c.type === 'trak' ? keep[k++] : c));
    return { dropped: drop.size, moved };
  }

  function stripMeta(moov) {
    let removed = 0;
    const walk = (n) => {
      if (!n.children) return;
      const before = n.children.length;
      n.children = n.children.filter((c) => !STRIP_META.has(c.type));
      removed += before - n.children.length;
      n.children.forEach(walk);
    };
    walk(moov);
    return removed;
  }

  /* ── fragmented MP4 (fMP4) defragmentation ─────────────────────────────
     Downloads (Pexels), live/screen recordings and DASH-style exports store the
     samples in moof/mdat fragments with empty sample tables in moov, so the
     Prism patch has nothing to patch. Rebuild a plain fast-start MP4 first:
     read every fragment's sample map (tfhd/tfdt/trun + trex defaults), then
     write real sample tables (stts/ctts/stsc/stsz/stss/stco) and lay the
     original sample bytes out as Blob slices — no decode, no re-encode, and
     no copy of the media data. Anything we cannot map exactly is an explicit
     error, never a silent pass-through. */
  const fragError = (msg) => new EngineError('frag', msg);
  const i32 = (b, o) => u32(b, o) | 0;

  function trexDefaults(moov) {
    const out = new Map();
    const mvex = child(moov, 'mvex');
    (mvex && mvex.children || []).filter((c) => c.type === 'trex').forEach((trex) => {
      const p = payload(trex);
      out.set(u32(p, 4), { desc: u32(p, 8), dur: u32(p, 12), size: u32(p, 16), flags: u32(p, 20) });
    });
    return out;
  }

  // sample map of every fragment, per track, as parallel number arrays
  async function parseFragments(file, top, moov, checkAbort = () => {}) {
    const traks = (moov.children || []).filter((c) => c.type === 'trak');
    const byId = new Map();
    traks.forEach((trak) => {
      const hdlr = path(trak, 'mdia', 'hdlr');
      const mdhd = path(trak, 'mdia', 'mdhd');
      const mp = mdhd && payload(mdhd);
      const stsd = path(trak, 'mdia', 'minf', 'stbl', 'stsd');
      byId.set(trackId(trak), {
        id: trackId(trak), trak,
        kind: hdlr ? fourcc(payload(hdlr), 8) : '?',
        timescale: mp ? u32(mp, mp[0] === 1 ? 20 : 12) : 0,
        encrypted: !!(stsd && (indexOfFourcc(payload(stsd), 'sinf') > -1)),
        offsets: [], sizes: [], durs: [], ctos: [], flags: [], dtss: [], nextDts: null
      });
    });
    const defaults = trexDefaults(moov);
    const mdats = top.filter((b) => b.type === 'mdat');
    const inMdat = (off, size) => mdats.some((m) => off >= m.start + m.hdr && off + size <= m.start + m.size);
    let prevDataEnd = null;
    for (const moofBox of top.filter((b) => b.type === 'moof')) {
      checkAbort();
      const buf = await read(file, moofBox.start, moofBox.size);
      const moof = { type: 'moof', raw: buf, hdr: moofBox.hdr, children: parseTree(buf, moofBox.hdr, buf.length) };
      for (const traf of (moof.children || []).filter((c) => c.type === 'traf')) {
        const tfhd = child(traf, 'tfhd');
        if (!tfhd) throw fragError('A fragment has no track header (tfhd).');
        if (child(traf, 'senc')) throw fragError('This fragmented file is encrypted, so it cannot be rebuilt.');
        const hp = payload(tfhd);
        const hFlags = (hp[1] << 16) | (hp[2] << 8) | hp[3];
        const track = byId.get(u32(hp, 4));
        if (!track) throw fragError('A fragment belongs to a track that is not in the movie header.');
        if (track.encrypted) throw fragError('This fragmented file is encrypted, so it cannot be rebuilt.');
        let q = 8, baseOffset = null, desc = null, defDur = null, defSize = null, defFlags = null;
        if (hFlags & 0x000001) { baseOffset = u64(hp, q); q += 8; }
        if (hFlags & 0x000002) { desc = u32(hp, q); q += 4; }
        if (hFlags & 0x000008) { defDur = u32(hp, q); q += 4; }
        if (hFlags & 0x000010) { defSize = u32(hp, q); q += 4; }
        if (hFlags & 0x000020) { defFlags = u32(hp, q); q += 4; }
        const trex = defaults.get(track.id) || {};
        if ((desc != null ? desc : trex.desc || 1) !== 1) throw fragError('This fragmented file switches sample descriptions mid-stream, which Rise cannot rebuild yet.');
        const base = baseOffset != null ? baseOffset : (hFlags & 0x020000) ? moofBox.start : (prevDataEnd != null ? prevDataEnd : moofBox.start);
        const tfdt = child(traf, 'tfdt');
        let dts;
        if (tfdt) { const p = payload(tfdt); dts = p[0] === 1 ? u64(p, 4) : u32(p, 4); }
        else dts = track.nextDts != null ? track.nextDts : 0;
        let cursor = null;
        for (const trun of (traf.children || []).filter((c) => c.type === 'trun')) {
          const p = payload(trun);
          const version = p[0], tFlags = (p[1] << 16) | (p[2] << 8) | p[3];
          const count = u32(p, 4);
          let r = 8, dataOffset = null, firstFlags = null;
          if (tFlags & 0x000001) { dataOffset = i32(p, r); r += 4; }
          if (tFlags & 0x000004) { firstFlags = u32(p, r); r += 4; }
          const hasDur = !!(tFlags & 0x000100), hasSize = !!(tFlags & 0x000200),
            hasFlags = !!(tFlags & 0x000400), hasCto = !!(tFlags & 0x000800);
          const entry = (hasDur ? 4 : 0) + (hasSize ? 4 : 0) + (hasFlags ? 4 : 0) + (hasCto ? 4 : 0);
          if (r + count * entry > p.length) throw fragError('A fragment sample table is cut short.');
          let at = dataOffset != null ? base + dataOffset : (cursor != null ? cursor : moofBox.start + moofBox.size);
          for (let i = 0; i < count; i++, r += entry) {
            let s = r;
            const dur = hasDur ? u32(p, s) : (defDur != null ? defDur : trex.dur); if (hasDur) s += 4;
            const size = hasSize ? u32(p, s) : (defSize != null ? defSize : trex.size); if (hasSize) s += 4;
            let flags = hasFlags ? u32(p, s) : (defFlags != null ? defFlags : trex.flags || 0); if (hasFlags) s += 4;
            const cto = hasCto ? (version === 1 ? i32(p, s) : u32(p, s)) : 0;
            if (i === 0 && firstFlags != null) flags = firstFlags;
            if (!dur) throw fragError('A fragment sample has no duration, so its timing cannot be rebuilt.');
            if (!size || at < 0 || at + size > file.size || !inMdat(at, size)) throw fragError('A fragment sample points outside the media data.');
            track.offsets.push(at); track.sizes.push(size); track.durs.push(dur);
            track.ctos.push(cto); track.flags.push(flags); track.dtss.push(dts);
            at += size; dts += dur;
          }
          cursor = at;
        }
        track.nextDts = dts;
        if (cursor != null) prevDataEnd = cursor;
      }
    }
    byId.forEach((track) => {
      const n = track.sizes.length;
      track.samples = n;
      if (!n) return;
      let presStart = Infinity, presEnd = -Infinity, bytesTotal = 0;
      for (let i = 0; i < n; i++) {
        presStart = Math.min(presStart, track.dtss[i] + track.ctos[i]);
        presEnd = Math.max(presEnd, track.dtss[i] + track.ctos[i] + track.durs[i]);
        bytesTotal += track.sizes[i];
      }
      track.presStart = presStart; track.presEnd = presEnd; track.bytes = bytesTotal;
      track.decodeSpan = track.dtss[n - 1] + track.durs[n - 1] - track.dtss[0];
    });
    return byId;
  }

  function rleEntries(values) {
    const runs = [];
    for (const v of values) {
      const last = runs[runs.length - 1];
      if (last && last[1] === v) last[0]++; else runs.push([1, v]);
    }
    return runs;
  }
  const tableBox = (type, rows, version = 0) => {
    const body = new Uint8Array(8 + rows.length * 8);
    body[0] = version; w32(body, 4, rows.length);
    rows.forEach(([a, b], i) => { w32(body, 8 + i * 8, a); w32(body, 12 + i * 8, b); });
    return leaf(type, body);
  };

  // mvhd/mdhd/tkhd duration, upgrading the box to version 1 only if it overflows
  function setHeaderDuration(node, duration) {
    if (!node) return;
    const p = payload(node), v1 = p[0] === 1;
    const at = node.type === 'tkhd' ? (v1 ? 28 : 20) : (v1 ? 24 : 16);
    if (v1) { const r = node.raw.slice(); w64(r, node.hdr + at, duration); node.raw = r; return; }
    if (duration <= 0xFFFFFFFF) { const r = node.raw.slice(); w32(r, node.hdr + at, duration); node.raw = r; return; }
    const head = node.type === 'tkhd'
      ? bytes(be32(0x01000000), zeros(4), p.subarray(4, 12), zeros(4), p.subarray(12, 20), zeros(4))
      : bytes(be32(0x01000000), zeros(4), p.subarray(4, 12), zeros(4), p.subarray(12, 16));
    const body = new Uint8Array(head.length + 8 + (p.length - at - 4));
    body.set(head, 0); w64(body, head.length, duration); body.set(p.subarray(at + 4), head.length + 8);
    node.raw = box(node.type, body); node.hdr = 8;
  }

  async function defragment(file, top, moov, info, onStep, checkAbort) {
    const byId = await parseFragments(file, top, moov, checkAbort);
    const tracks = [...byId.values()].filter((t) => t.samples);
    const video = tracks.find((t) => t.kind === 'vide');
    if (!video) throw fragError('No video samples were found in the fragments.');
    if (!video.timescale) throw fragError('The video track has no timescale, so its timing cannot be rebuilt.');
    tracks.forEach((t) => { if (!t.timescale) throw fragError('A track has no timescale, so its timing cannot be rebuilt.'); });

    // chunks: runs of one track's samples that are already contiguous in the source
    // (a fragment's samples are), capped so no single slice is enormous on a phone
    const chunks = [];
    tracks.forEach((track) => {
      track.chunks = [];
      for (let i = 0; i < track.samples;) {
        let count = 1, bytesTotal = track.sizes[i];
        while (i + count < track.samples && count < 1024 && bytesTotal < 8 * 1024 * 1024 &&
          track.offsets[i + count] === track.offsets[i] + bytesTotal) { bytesTotal += track.sizes[i + count]; count++; }
        const chunk = { track, first: i, count, src: track.offsets[i], bytes: bytesTotal, atSec: track.dtss[i] / track.timescale };
        track.chunks.push(chunk); chunks.push(chunk);
        i += count;
      }
    });
    chunks.sort((a, b) => a.atSec - b.atSec || a.track.id - b.track.id);

    const mvhd = child(moov, 'mvhd');
    const movieTimescale = mvhd ? u32(payload(mvhd), payload(mvhd)[0] === 1 ? 20 : 12) : 1000;
    const globalStart = Math.min(...tracks.map((t) => t.presStart / t.timescale));
    const globalEnd = Math.max(...tracks.map((t) => t.presEnd / t.timescale));
    const wide = file.size > 0xF0000000;

    tracks.forEach((track) => {
      const stbl = path(track.trak, 'mdia', 'minf', 'stbl');
      if (!stbl) throw fragError('A track has no sample table to rebuild into.');
      const keep = (stbl.children || []).filter((c) => !['stts', 'ctts', 'stsc', 'stsz', 'stco', 'co64', 'stss', 'sdtp', 'sbgp', 'sgpd'].includes(c.type));
      const tables = [tableBox('stts', rleEntries(track.durs))];
      if (track.ctos.some((c) => c !== 0)) tables.push(tableBox('ctts', rleEntries(track.ctos), track.ctos.some((c) => c < 0) ? 1 : 0));
      const scRows = [];
      track.chunks.forEach((chunk, i) => {
        const last = scRows[scRows.length - 1];
        if (!last || last[1] !== chunk.count) scRows.push([i + 1, chunk.count]);
      });
      tables.push({ type: 'stsc', raw: box('stsc', bytes(zeros(4), be32(scRows.length),
        ...scRows.map(([first, count]) => bytes(be32(first), be32(count), be32(1))))), hdr: 8 });
      const szBody = new Uint8Array(12 + track.samples * 4);
      w32(szBody, 8, track.samples);
      track.sizes.forEach((s, i) => w32(szBody, 12 + i * 4, s));
      tables.push(leaf('stsz', szBody));
      const syncKnown = track.flags.some((f) => f !== 0);
      const sync = [];
      if (syncKnown) track.flags.forEach((f, i) => { if (!(f & 0x00010000)) sync.push(i + 1); });
      if (syncKnown && sync.length && sync.length < track.samples) {
        const ssBody = new Uint8Array(8 + sync.length * 4);
        w32(ssBody, 4, sync.length);
        sync.forEach((s, i) => w32(ssBody, 8 + i * 4, s));
        tables.push(leaf('stss', ssBody));
      }
      const coBody = new Uint8Array(8 + track.chunks.length * (wide ? 8 : 4));
      w32(coBody, 4, track.chunks.length);
      track.coNode = leaf(wide ? 'co64' : 'stco', coBody);
      tables.push(track.coNode);
      const stsdAt = keep.findIndex((c) => c.type === 'stsd');
      stbl.children = [...keep.slice(0, stsdAt + 1), ...tables, ...keep.slice(stsdAt + 1)];

      setHeaderDuration(path(track.trak, 'mdia', 'mdhd'), track.decodeSpan);
      const spanSec = (track.presEnd - track.presStart) / track.timescale;
      setHeaderDuration(child(track.trak, 'tkhd'), Math.round(spanSec * movieTimescale));
      // edit list: keep a real one; otherwise map presentation time (and any
      // start offset between tracks, so audio stays in sync) explicitly
      const edts = child(track.trak, 'edts');
      const elst = edts && child(edts, 'elst');
      const elstReal = elst && (() => { const p = payload(elst); return u32(p, 4) > 0 && (p[0] === 1 ? u64(p, 8) : u32(p, 8)) > 0; })();
      if (!elstReal) {
        const lead = Math.round((track.presStart / track.timescale - globalStart) * movieTimescale);
        const seg = Math.round(spanSec * movieTimescale);
        const v1 = seg > 0xFFFFFFFF || track.presStart > 0x7FFFFFFF || lead > 0xFFFFFFFF;
        const entries = [];
        if (lead > 0) entries.push(v1 ? bytes(zeros(4), be32(lead), Uint8Array.of(255, 255, 255, 255, 255, 255, 255, 255), be32(0x10000))
          : bytes(be32(lead), Uint8Array.of(255, 255, 255, 255), be32(0x10000)));
        entries.push(v1 ? bytes(zeros(4), be32(seg), zeros(4), be32(track.presStart), be32(0x10000))
          : bytes(be32(seg), be32(track.presStart), be32(0x10000)));
        const node = leaf('elst', bytes(Uint8Array.of(v1 ? 1 : 0, 0, 0, 0), be32(entries.length), ...entries));
        if (edts) edts.children = [node];
        else track.trak.children.splice(1, 0, { type: 'edts', children: [node] });
      }
    });
    // tracks with no fragment samples (metadata etc.) cannot survive the rebuild
    const dropped = (moov.children || []).filter((c) => c.type === 'trak' && !tracks.some((t) => t.trak === c)).length;
    moov.children = (moov.children || []).filter((c) => c.type !== 'mvex' && !(c.type === 'trak' && !tracks.some((t) => t.trak === c)));
    setHeaderDuration(mvhd, Math.round((globalEnd - globalStart) * movieTimescale));

    const ftyp = newFtyp(info);
    const mediaBytes = chunks.reduce((s, c) => s + c.bytes, 0);
    const mdatHdr = mediaBytes + 8 > 0xFFFFFFFF ? 16 : 8;
    let moovBytes = serialize(moov); // placeholder offsets: same length once filled
    let cursor = ftyp.length + moovBytes.length + mdatHdr;
    chunks.forEach((chunk) => { chunk.outAt = cursor; cursor += chunk.bytes; });
    tracks.forEach((track) => {
      const body = track.coNode.raw.subarray(8);
      track.chunks.forEach((chunk, i) => wide ? w64(body, 8 + i * 8, chunk.outAt) : w32(body, 8 + i * 4, chunk.outAt));
    });
    moovBytes = serialize(moov);
    const mdatHead = new Uint8Array(mdatHdr);
    if (mdatHdr === 16) { w32(mdatHead, 0, 1); mdatHead.set(ascii('mdat'), 4); w64(mdatHead, 8, mediaBytes + 16); }
    else { w32(mdatHead, 0, mediaBytes + 8); mdatHead.set(ascii('mdat'), 4); }
    checkAbort();
    onStep('Assembling rebuilt file…', 45);
    const parts = [ftyp, moovBytes, mdatHead, ...chunks.map((c) => file.slice(c.src, c.src + c.bytes))];
    const blob = new Blob(parts, { type: 'video/mp4' });
    const check = await analyse(blob);
    if (check.info.fragmented || !check.info.video || !check.info.fps) throw fragError('The rebuilt file did not verify as a normal MP4.');
    return { blob, samples: tracks.reduce((s, t) => s + t.samples, 0), chunks: chunks.length, dropped };
  }

  async function analyse(file) {
    if (!file || !file.size) throw new EngineError('empty', 'That file is empty — pick the exported video again.');
    if (file.size < 16) throw new EngineError('broken', 'That file is too small to be a video — export it again.');
    const top = await scanTop(file);
    const moovBox = top.find((b) => b.type === 'moov');
    if (!moovBox) throw new EngineError('nomoov', 'This file has no movie header (moov) — it is not a finished MP4/MOV export.');
    if (!top.some((b) => b.type === 'mdat')) throw new EngineError('nomdat', 'This file contains no media data.');
    const ftypBox = top.find((b) => b.type === 'ftyp');
    const ftyp = ftypBox ? await read(file, ftypBox.start, Math.min(ftypBox.size, 256)) : null;
    if (moovBox.start + moovBox.size > file.size) throw new EngineError('broken', 'This file is cut short — it did not finish saving or copying. Export or copy it again.');
    const moovBuf = await read(file, moovBox.start, moovBox.size);
    const moov = { type: 'moov', raw: moovBuf, hdr: moovBox.hdr, children: parseTree(moovBuf, moovBox.hdr, moovBuf.length) };
    const info = summarise(file, top, moov, ftyp);
    if (info.fragmented) {
      // the sample tables are empty, so read the real timing from the fragments:
      // the page (and the credit cost) should see the true fps and duration
      try {
        const byId = await parseFragments(file, top, moov);
        info.tracks.forEach((t) => {
          const f = byId.get(t.id);
          if (!f || !f.samples || !f.timescale) return;
          t.samples = f.samples; t.bytes = f.bytes; t.timescale = f.timescale;
          t.duration = f.decodeSpan;
          if (t.kind === 'vide' && f.decodeSpan) t.fps = f.samples * f.timescale / f.decodeSpan;
        });
        const spans = [...byId.values()].filter((f) => f.samples && f.timescale)
          .map((f) => [(f.presStart) / f.timescale, f.presEnd / f.timescale]);
        if (spans.length) info.duration = Math.max(...spans.map((s) => s[1])) - Math.min(...spans.map((s) => s[0]));
        if (info.video && info.video.fps) info.fps = Math.round(info.video.fps * 100) / 100;
        if (info.duration) info.bitrate = file.size * 8 / info.duration;
      } catch (e) { info.fragError = e.message; }
      info.health = health(info);
    }
    return { top, moov, info };
  }


  /* ── HD quality method ('hdq') ─────────────────────────────────────────
     Container-only, like every Prism method: no decode, no re-encode.
     • Bitrate declarations are made honest: every btrt in a sample entry
       gets bufferSizeDB 0 and maxBitrate = avgBitrate, and the esds
       DecoderConfigDescriptor gets maxBitrate = avgBitrate.
     • The last four AAC samples are re-pointed at a small new mdat at the
       very end of the file holding four fixed 15-byte AAC frames (a
       program_config_element matching the track's sampling rate). Their sizes become 15 and the audio chunk
       tables (stsc/stsz/stco|co64) are rebuilt so the final chunk carries
       exactly those four samples. Frame counts, timescales and durations
       are untouched; the original video and audio bytes are not modified.
     • Layout: ftyp, then the new moov up front, then every original box in
       its original order with the old moov (bitrates fixed the same way)
       renamed to free in place, then the new tail mdat.
     The method needs an AAC track; anything it cannot map exactly raises
     an 'hdq' error and patch() falls back to the timecode method. */
  const hdqError = (msg) => new EngineError('hdq', msg);
  const SF_TABLE = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

  // MPEG-4 descriptor walk: tag, then a 1–4 byte 7-bit length
  function eachDescriptor(buf, start, end, fn) {
    let p = start;
    while (p + 2 <= end) {
      const tag = buf[p];
      let len = 0, q = p + 1, more = true, guard = 0;
      while (more && q < end && guard++ < 4) { const b = buf[q++]; len = (len << 7) | (b & 0x7F); more = !!(b & 0x80); }
      if (q + len > end) return;
      fn(tag, q, q + len);
      p = q + len;
    }
  }
  function esDescriptorInner(buf, start, end) {
    // ES_Descriptor: ES_ID(2) + flags(1) + optional fields, then child descriptors
    if (start + 3 > end) return null;
    const flags = buf[start + 2];
    let p = start + 3;
    if (flags & 0x80) p += 2;
    if (flags & 0x40) { if (p >= end) return null; p += 1 + buf[p]; }
    if (flags & 0x20) p += 2;
    return p <= end ? p : null;
  }
  // fix btrt + esds bitrate declarations anywhere inside buf (a moov or an stsd)
  function fixBitrateDecls(buf) {
    let fixed = 0;
    for (let i = 4; i + 4 <= buf.length; i++) {
      const type = fourcc(buf, i), size = u32(buf, i - 4);
      if (size < 8 || i - 4 + size > buf.length) continue;
      if (type === 'btrt' && size === 20) {
        const avg = u32(buf, i + 12);
        w32(buf, i + 4, 0); w32(buf, i + 8, avg);
        fixed++;
      } else if (type === 'esds' && size >= 12) {
        const walk = (a, b) => eachDescriptor(buf, a, b, (tag, cs, ce) => {
          if (tag === 0x03) { const inner = esDescriptorInner(buf, cs, ce); if (inner != null) walk(inner, ce); }
          else if (tag === 0x04 && ce - cs >= 13) {
            // objectType(1) streamType(1) bufferSizeDB(3) maxBitrate(4) avgBitrate(4)
            w32(buf, cs + 5, u32(buf, cs + 9));
            fixed++;
            walk(cs + 13, ce);
          }
        });
        walk(i + 8, i - 4 + size); // skip version/flags
      }
    }
    return fixed;
  }

  // sampling-frequency index, channel count and PCE profile for an mp4a entry
  function aacConfig(stsd, timescale) {
    const p = payload(stsd);
    let sfIndex = SF_TABLE.indexOf(timescale), channels = p.length >= 34 ? u16(p, 32) : 0, profile = 1;
    const at = indexOfFourcc(p, 'esds');
    if (at > 3) {
      const size = u32(p, at - 4);
      if (size >= 12 && at - 4 + size <= p.length) {
        let asc = null;
        const walk = (a, b) => eachDescriptor(p, a, b, (tag, cs, ce) => {
          if (tag === 0x03) { const inner = esDescriptorInner(p, cs, ce); if (inner != null) walk(inner, ce); }
          else if (tag === 0x04 && ce - cs >= 13) walk(cs + 13, ce);
          else if (tag === 0x05 && ce > cs) asc = p.subarray(cs, ce);
        });
        walk(at + 8, at - 4 + size);
        if (asc && asc.length >= 2) {
          let bits = 0, nbits = 0, pos = 0;
          const get = (n) => {
            while (nbits < n && pos < asc.length) { bits = (bits << 8) | asc[pos++]; nbits += 8; }
            nbits -= n;
            return (bits >>> nbits) & ((1 << n) - 1);
          };
          let objectType = get(5);
          if (objectType === 31) objectType = 32 + get(6);
          const sf = get(4);
          if (sf === 15) get(24); else if (sf < SF_TABLE.length) sfIndex = sf;
          const chanCfg = get(4);
          if (chanCfg >= 1 && chanCfg <= 7) channels = chanCfg === 7 ? 8 : chanCfg;
          profile = objectType === 1 ? 0 : objectType === 3 ? 2 : 1;
        }
      }
    }
    if (sfIndex < 0) throw hdqError('the audio sampling rate is not a standard AAC rate');
    if (!channels || channels > 8) throw hdqError('the audio channel count could not be read');
    return { sfIndex, channels, profile };
  }

  // one fixed 15-byte AAC frame: a program_config_element for the track's own
  // sampling rate and channel layout, the end marker, then zero padding
  function aacTailFrame(cfg) {
    const layouts = {
      1: { front: [[0, 0]] },
      2: { front: [[1, 0]] },
      3: { front: [[0, 0], [1, 1]] },
      4: { front: [[0, 0], [1, 1]], back: [[0, 2]] },
      5: { front: [[0, 0], [1, 1]], back: [[1, 2]] },
      6: { front: [[0, 0], [1, 1]], back: [[1, 2]], lfe: 1 },
      7: { front: [[0, 0], [1, 1]], side: [[1, 2]], back: [[0, 3]], lfe: 1 },
      8: { front: [[0, 0], [1, 1]], side: [[1, 2]], back: [[1, 3]], lfe: 1 }
    };
    const lay = layouts[cfg.channels] || layouts[2];
    const front = lay.front || [], side = lay.side || [], back = lay.back || [], lfe = lay.lfe || 0;
    const bits = [];
    const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    put(5, 3);               // element id: program_config_element
    put(0, 4);               // element_instance_tag
    put(cfg.profile, 2);
    put(cfg.sfIndex, 4);
    put(front.length, 4); put(side.length, 4); put(back.length, 4);
    put(lfe, 2); put(0, 3); put(0, 4); // lfe / assoc-data / valid-cc counts
    put(0, 1); put(0, 1); put(0, 1);   // mono / stereo / matrix mixdown absent
    [...front, ...side, ...back].forEach(([isCpe, tag]) => { put(isCpe, 1); put(tag, 4); });
    for (let i = 0; i < lfe; i++) put(0, 4);
    put(0, 8);               // comment_field_bytes
    while (bits.length % 8) bits.push(0); // byte_align
    put(7, 3);               // element id: end
    while (bits.length % 8) bits.push(0);
    if (bits.length > 120) throw hdqError('the audio tail frame does not fit');
    while (bits.length < 120) bits.push(0); // pad to the fixed 15 bytes
    const out = new Uint8Array(15);
    bits.forEach((b, i) => { if (b) out[i >> 3] |= 1 << (7 - (i & 7)); });
    return out;
  }

  const trakKind = (t) => { const h = path(t, 'mdia', 'hdlr'); return h ? fourcc(payload(h), 8) : '?'; };
  const trakCodec = (t) => { const d = path(t, 'mdia', 'minf', 'stbl', 'stsd'); return d ? fourcc(payload(d), 12) : '?'; };

  async function hdqPatch(file, top, moov, info, log, onStep, checkAbort) {
    const traks = (moov.children || []).filter((c) => c.type === 'trak');
    if (!traks.some((t) => trakKind(t) === 'vide')) throw hdqError('the file has no video track');
    const audio = traks.find((t) => trakKind(t) === 'soun' && trakCodec(t) === 'mp4a');
    if (!audio) throw hdqError(info.audio ? 'the sound is not AAC' : 'the clip has no sound');
    const stbl = path(audio, 'mdia', 'minf', 'stbl');
    const stsd = child(stbl, 'stsd');
    if (indexOfFourcc(payload(stsd), 'sinf') > -1) throw hdqError('the audio track is encrypted');
    const mdhd = path(audio, 'mdia', 'mdhd');
    const mp = payload(mdhd);
    const timescale = u32(mp, mp[0] === 1 ? 20 : 12);
    const cfg = aacConfig(stsd, timescale);

    // audio sample/chunk map, exactly as the tables describe it
    const szNode = child(stbl, 'stsz'), scNode = child(stbl, 'stsc');
    const coNode = child(stbl, 'stco') || child(stbl, 'co64');
    if (!szNode || !scNode || !coNode) throw hdqError('the audio sample tables are incomplete');
    const sp = payload(szNode), fixedSize = u32(sp, 4), sampleCount = u32(sp, 8);
    if (sampleCount < 8) throw hdqError('the audio track is too short');
    if (!fixedSize && sp.length < 12 + sampleCount * 4) throw hdqError('the audio size table is cut short');
    const sizes = new Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) sizes[i] = fixedSize || u32(sp, 12 + i * 4);
    const cp = payload(scNode), scRows = Math.min(u32(cp, 4), Math.max(0, (cp.length - 8) / 12 | 0));
    const op = payload(coNode), wide0 = coNode.type === 'co64';
    const chunkCount = Math.min(u32(op, 4), Math.max(0, (op.length - 8) / (wide0 ? 8 : 4) | 0));
    if (!scRows || !chunkCount) throw hdqError('the audio chunk tables are empty');
    const chunks = [];
    let mapped = 0;
    for (let c = 0; c < chunkCount; c++) {
      let per = 0, sdi = 1;
      for (let r = 0; r < scRows; r++) {
        if (u32(cp, 8 + r * 12) <= c + 1) { per = u32(cp, 8 + r * 12 + 4); sdi = u32(cp, 8 + r * 12 + 8); }
      }
      if (!per) throw hdqError('the audio chunk table does not cover every chunk');
      chunks.push({ offset: wide0 ? u64(op, 8 + c * 8) : u32(op, 8 + c * 4), count: per, sdi });
      mapped += per;
    }
    if (mapped !== sampleCount) throw hdqError('the audio chunk table does not match the sample count');

    checkAbort();
    onStep('Preparing HD quality header…', 40);
    // honest bitrate declarations in the new header (every track's sample entry)
    let decls = 0;
    traks.forEach((t) => {
      const d = path(t, 'mdia', 'minf', 'stbl', 'stsd');
      if (!d) return;
      const copy = d.raw.slice();
      decls += fixBitrateDecls(copy);
      d.raw = copy;
    });

    // last four samples move to the tail chunk; their sizes become 15
    const tailSdi = chunks[chunks.length - 1].sdi;
    let toMove = 4;
    while (toMove > 0 && chunks.length) {
      const last = chunks[chunks.length - 1];
      const take = Math.min(toMove, last.count);
      last.count -= take; toMove -= take;
      if (!last.count) chunks.pop();
    }
    if (toMove) throw hdqError('the audio track is too short');
    for (let i = sampleCount - 4; i < sampleCount; i++) sizes[i] = 15;
    const newChunks = [...chunks, { offset: 0, count: 4, sdi: tailSdi, tail: true }];

    // rebuilt audio tables (stco/co64 offsets are filled once the layout settles)
    const szBody = new Uint8Array(12 + sampleCount * 4);
    w32(szBody, 8, sampleCount);
    sizes.forEach((z, i) => w32(szBody, 12 + i * 4, z));
    setFullBox(szNode, 'stsz', szBody);
    const scOut = [];
    newChunks.forEach((c, i) => {
      const last = scOut[scOut.length - 1];
      if (!last || last[1] !== c.count || last[2] !== c.sdi) scOut.push([i + 1, c.count, c.sdi]);
    });
    setFullBox(scNode, 'stsc', bytes(zeros(4), be32(scOut.length),
      ...scOut.map(([first, count, sdi]) => bytes(be32(first), be32(count), be32(sdi)))));
    const coIdx = stbl.children.indexOf(coNode);
    let audioWide = wide0 || file.size > 0xF0000000;
    const writeAudioOffsets = (offs) => {
      const body = new Uint8Array(8 + offs.length * (audioWide ? 8 : 4));
      w32(body, 4, offs.length);
      offs.forEach((v, i) => audioWide ? w64(body, 8 + i * 8, v) : w32(body, 8 + i * 4, v));
      stbl.children[coIdx] = leaf(audioWide ? 'co64' : 'stco', body);
    };
    writeAudioOffsets(newChunks.map(() => 0));

    // every other track keeps its chunks; they only shift by the inserted header
    const otherTables = chunkTables(moov).filter((t) => t.stbl !== stbl);

    // head: original ftyp (a MOV gets an MP4 ftyp instead), then the new moov
    const ftypBox = top.find((b) => b.type === 'ftyp');
    const moovBox = top.find((b) => b.type === 'moov');
    const headEnd = ftypBox ? ftypBox.start + ftypBox.size : 0;
    const headParts = [];
    let headDelta;
    if (ftypBox && !info.isMov) { headParts.push(file.slice(0, headEnd)); headDelta = 0; }
    else {
      if (ftypBox && ftypBox.start) headParts.push(file.slice(0, ftypBox.start));
      const nf = newFtyp(info);
      headParts.push(nf);
      headDelta = nf.length - (ftypBox ? ftypBox.size : 0);
    }
    const allOffsets = [...otherTables.flatMap((t) => t.offs), ...chunks.map((c) => c.offset)];
    if (allOffsets.some((v) => v < headEnd)) throw hdqError('a chunk points into the file header');

    // the old moov stays in place as a free box, bitrates fixed the same way
    const oldMoov = (await read(file, moovBox.start, moovBox.size)).slice();
    fixBitrateDecls(oldMoov);
    oldMoov.set(ascii('free'), 4);

    const frame = aacTailFrame(cfg);
    const tailMdat = box('mdat', bytes(frame, frame, frame, frame));

    checkAbort();
    onStep('Relocating chunk offsets…', 60);
    let moovBytes = serialize(moov);
    for (let pass = 0; pass < 6; pass++) {
      const shift = moovBytes.length + headDelta;
      const tailAt = file.size + shift + 8; // tail mdat header, then its four frames
      let promoted = false;
      otherTables.forEach((t) => {
        const offs = t.offs.map((v) => v + shift);
        if (!t.wide && offs.some((v) => v > 0xFFFFFFFF)) { t.wide = true; promoted = true; }
        writeChunkTable(t, offs);
      });
      const audioOffs = newChunks.map((c) => (c.tail ? tailAt : c.offset + shift));
      if (!audioWide && audioOffs.some((v) => v > 0xFFFFFFFF)) { audioWide = true; promoted = true; }
      writeAudioOffsets(audioOffs);
      const next = serialize(moov);
      const settled = next.length === moovBytes.length && !promoted;
      moovBytes = next;
      if (settled) break;
    }

    checkAbort();
    onStep('Assembling file…', 85);
    const parts = [...headParts, moovBytes,
      file.slice(headEnd, moovBox.start), oldMoov,
      file.slice(moovBox.start + moovBox.size, file.size), tailMdat];
    const blob = new Blob(parts, { type: 'video/mp4' });

    checkAbort();
    onStep('Verifying output…', 95);
    const check = await analyse(blob);
    if (!check.info.fastStart || check.info.tracks.length !== info.tracks.length ||
      !check.info.video || check.info.width !== info.width || check.info.height !== info.height ||
      Math.abs((check.info.fps || 0) - (info.fps || 0)) > 0.01 ||
      !check.info.audio || check.info.audio.szCount !== sampleCount ||
      !check.info.audio.lastSizes.every((z) => z === 15)) {
      throw hdqError('the rebuilt header did not verify');
    }
    log.push(`HD quality: bitrate declarations corrected (${decls} box${decls === 1 ? '' : 'es'}), last 4 audio samples re-pointed to a 15-byte tail frame each.`);
    log.push('Movie header moved to the front; the original header is kept in place as free space.');
    log.push('Video and audio streams copied byte-for-byte — nothing re-encoded.');
    return { blob, after: check.info };
  }

  /* ── Smooth 120 method ('smooth') ─────────────────────────────────────
     For high-frame-rate clips: every timescale (mvhd + each mdhd) and its
     matching duration are divided by div = round(fps / 30), so the file
     reads as ~30 fps while every frame stays in place; the span the frame
     table describes grows ×div, so players show a longer, slower clip.
     Nothing is decoded or re-encoded. */
  function divideTimescales(moov, div) {
    let n = 0;
    const fix = (node) => {
      if (!node) return;
      const p = payload(node);
      if (p[0] === 1) { w32(p, 20, Math.max(1, Math.floor(u32(p, 20) / div))); w64(p, 24, Math.floor(u64(p, 24) / div)); }
      else { w32(p, 12, Math.max(1, Math.floor(u32(p, 12) / div))); w32(p, 16, Math.floor(u32(p, 16) / div)); }
      n++;
    };
    fix(child(moov, 'mvhd'));
    (moov.children || []).filter((c) => c.type === 'trak').forEach((t) => fix(path(t, 'mdia', 'mdhd')));
    return n;
  }

  async function patch(file, opts = {}, onStep = () => {}) {
    const o = Object.assign({ stripMetadata: true, hvc1: true, tiktok: true }, opts);
    const checkAbort = () => { if (o.signal && o.signal.aborted) throw new EngineError('aborted', 'Processing was cancelled — your original file was left untouched.'); };
    checkAbort();
    const t0 = performance.now();
    onStep('Reading container…', 10);
    let { top, moov, info } = await analyse(file);
    const log = [];
    let defragmented = false;

    if (info.fragmented) {
      // never pass a fragmented file through silently: rebuild it into a plain
      // MP4 first so the Prism patch below really applies, or stop with a
      // plain explanation that quality would not be kept
      onStep('Rebuilding fragmented file…', 25);
      let rebuilt;
      try { rebuilt = await defragment(file, top, moov, info, onStep, checkAbort); }
      catch (e) {
        if (e.code === 'aborted') throw e;
        throw new EngineError('frag', `This file was saved in pieces (fragmented MP4) and Rise could not rebuild it, so Prism was NOT applied and quality would not be kept. Export it again from your editor as a normal MP4. (${e.message})`);
      }
      const name = file.name || 'video.mp4';
      file = typeof File !== 'undefined' ? new File([rebuilt.blob], name, { type: 'video/mp4' }) : rebuilt.blob;
      if (!file.name) file.name = name;
      ({ top, moov, info } = await analyse(file));
      defragmented = true;
      log.push(`Fragmented MP4 rebuilt into a normal MP4 (${rebuilt.samples.toLocaleString('en-US')} samples, no re-encoding) — Prism applied on top.`);
      if (rebuilt.dropped) log.push(`Removed ${rebuilt.dropped} empty track${rebuilt.dropped > 1 ? 's' : ''} that carried no samples.`);
    }

    checkAbort();
    onStep('Rewriting metadata…', 35);
    // method: 'hdq' (HD quality, needs AAC sound), 'smooth' (Smooth 120,
    // timescale division for high frame rates), 'frames' (reference 3.0),
    // 'timecode' (reference 3.5) or 'clean' (plain fast-start remux)
    let method = o.tiktok === false ? 'clean' : o.method || 'frames';
    let fallback = null, smoothDiv = 0;
    if (method === 'smooth') {
      smoothDiv = Math.max(2, Math.round((info.fps || 0) / 30));
      if (!info.video || (info.fps || 0) < 45) {
        // never silent: Smooth 120 only helps high frame rates
        fallback = 'the frame rate is too low for Smooth 120';
        log.push(`Smooth 120 not applied (${fallback}) — HD quality method used instead.`);
        method = 'hdq'; smoothDiv = 0;
      }
    }
    if (method === 'hdq') {
      try {
        const r = await hdqPatch(file, top, moov, info, log, onStep, checkAbort);
        return { blob: r.blob, info, after: r.after, log, defragmented, methodUsed: 'hdq', fallback, ms: performance.now() - t0 };
      } catch (e) {
        if (e.code === 'aborted') throw e;
        // never silent: say why, then run the timecode method on a fresh parse
        fallback = fallback ? `${fallback}; ${e.message}` : e.message;
        log.push(`HD quality method not applied (${e.message}) — Prism 3.5 timecode method used instead.`);
        ({ top, moov, info } = await analyse(file));
        method = 'timecode';
      }
    }
    const tiktok = method === 'timecode';
    const frames = method === 'frames' || method === 'lift4';
    if (method === 'clean' && o.stripMetadata) { const n = stripMeta(moov); if (n) log.push(`Removed ${n} metadata box${n > 1 ? 'es' : ''} (encoder tags, location).`); }
    if (method === 'clean' && o.hvc1 && relabelHev1(moov)) log.push('HEVC sample entry relabelled hev1 → hvc1.');

    // only Clean tidies tracks: Prism 3.5 and 3.0 keep every track exactly as filmed — that is the form verified
    // on TikTok, and dropping the iPhone's extra tracks made Prism 3.5 lose quality
    if (method === 'smooth') {
      const n = divideTimescales(moov, smoothDiv);
      log.push(`Smooth 120: ${n} timescale${n > 1 ? 's' : ''} divided by ${smoothDiv} — every frame kept, the clip now reads as about ${Math.round(info.fps / smoothDiv)} fps and ${smoothDiv}× longer.`);
    }
    const tidy = method === 'clean' ? tidyTracks(moov) : { dropped: 0, moved: false };
    if (tidy.dropped) log.push(`Removed ${tidy.dropped} track${tidy.dropped > 1 ? 's' : ''} TikTok can't use (spatial audio / metadata).`);
    if (tidy.moved) log.push('Video track moved first so every player shows the picture.');
    const tables = chunkTables(moov); // collected before any track is added
    let tc = null, pad = null;
    if (tiktok) {
      if (!o.keepDuration) maxMovieDuration(moov);
      log.push('TikTok mode: movie header duration set to maximum.');
      tc = addTimecode(moov, info, { keepGroups: o.keepGroups, keepMeta: o.keepMeta });
      if (tc) log.push(`TikTok mode: video joined alternate group 1, ${tc.fps} fps timecode track added.`);
    }
    if (frames) {
      pad = padFrames(moov, { consistent: method === 'lift4' });
      if (pad) log.push(`${method === 'lift4' ? 'Prism 4.0' : 'Frame method'}: ${PAD_FRAMES.toLocaleString('en-US')} padding frames added after ${pad.realSamples.toLocaleString('en-US')} real frames${method === 'lift4' ? ', timing tables kept readable for phones' : ''}.`);
    }
    const padTable = pad && tables.find((t) => t.stbl === pad.stbl);

    const replaceFtyp = method === 'clean' || info.isMov;
    const ftyp = replaceFtyp ? newFtyp(info) : null;
    if (replaceFtyp) log.push(info.isMov ? 'QuickTime MOV relabelled as MP4 (isom).' : 'File type brands normalised (isom / mp41).');

    // Output layout: fast start (ftyp, moov, media) except timecode mode, which keeps the original order
    const MOOV = { moov: true }, TAIL = tc ? box('mdat', zeros(4)) : null;
    let entries;
    if (tiktok) {
      entries = top.map((b) => (b.type === 'moov' ? MOOV : b.type === 'ftyp' && ftyp ? { bytes: ftyp } : { slice: b }));
      if (!top.some((b) => b.type === 'ftyp') && ftyp) entries.unshift({ bytes: ftyp });
      if (TAIL) entries.push({ bytes: TAIL, tail: true });
    } else {
      const head = ftyp ? { bytes: ftyp } : { slice: top.find((b) => b.type === 'ftyp') };
      const rest = top.filter((b) => b.type !== 'moov' && b.type !== 'ftyp' && (frames || !DROP_ON_TOP.has(b.type))).map((b) => ({ slice: b }));
      entries = [head.bytes || head.slice ? head : null, ...(frames ? rest.filter((e) => e.slice.type === 'free' || e.slice.type === 'skip') : []), MOOV,
        ...rest.filter((e) => !(frames && (e.slice.type === 'free' || e.slice.type === 'skip')))].filter(Boolean);
    }
    // frame method: the empty filler frame is appended inside the last mdat (header grows by 8)
    const padMdat = pad && [...entries].reverse().find((e) => e.slice && e.slice.type === 'mdat');
    if (padMdat) padMdat.pad = true;
    const padBytes = PAD_SAMPLE;
    const size = (e) => (e === MOOV ? moovBytes.length : e.bytes ? e.bytes.length : e.slice.size + (e.pad ? padBytes.length : 0));
    const slices = entries.filter((e) => e.slice);

    checkAbort();
    onStep('Relocating chunk offsets…', 60);
    let moovBytes;
    const layout = () => {
      moovBytes = serialize(moov);
      let cursor = 0;
      entries.forEach((e) => { e.at = cursor; cursor += size(e); });
    };
    // repeat until the header size settles (filler offsets and co64 promotion both change it)
    for (let pass = 0, prev = -1; pass < 6; pass++) {
      layout();
      if (moovBytes.length === prev) break;
      prev = moovBytes.length;
      const fillerAt = padMdat ? padMdat.at + padMdat.slice.size : 0;
      const offs = tables.map((t) => {
        const real = t.offs.map((off) => {
          const e = slices.find((s) => off >= s.slice.start && off < s.slice.start + s.slice.size);
          if (!e) throw new EngineError('offset', 'A chunk points outside the media data — the file is damaged.');
          return off - e.slice.start + e.at;
        });
        const all = t === padTable ? real.concat(new Array(PAD_FRAMES).fill(fillerAt)) : real;
        if (!t.wide && all.some((v) => v > 0xFFFFFFFF)) t.wide = true;
        return all;
      });
      tables.forEach((t, i) => writeChunkTable(t, offs[i]));
    }
    layout();
    if (tc) {
      // the timecode sample sits right after the trailing mdat header; same size, so layout holds
      const at = entries.find((e) => e.tail).at + 8;
      w32(tc.stco.raw, 16, at);
      moovBytes = serialize(moov);
    }
    if (!tiktok && !info.fastStart) log.push('Movie header moved to the front (fast start).');
    log.push(`Rewrote ${tables.reduce((s, t) => s + t.offs.length, 0).toLocaleString('en-US')} chunk offsets across ${tables.length} track${tables.length === 1 ? '' : 's'}.`);

    checkAbort();
    onStep('Assembling file…', 85);
    const parts = [];
    entries.forEach((e) => {
      if (e === MOOV) parts.push(moovBytes);
      else if (e.bytes) parts.push(e.bytes);
      else if (e.pad) {
        // rewrite the mdat header for the 8 extra bytes, keeping its 32/64-bit form
        const b = e.slice, total = b.size + padBytes.length, h = new Uint8Array(b.hdr);
        if (b.hdr === 16) { w32(h, 0, 1); h.set(ascii('mdat'), 4); w64(h, 8, total); } else { w32(h, 0, total); h.set(ascii('mdat'), 4); }
        parts.push(h, file.slice(b.start + b.hdr, b.start + b.size), padBytes);
      } else parts.push(file.slice(e.slice.start, e.slice.start + e.slice.size));
    });
    const blob = new Blob(parts, { type: 'video/mp4' });
    log.push('Video and audio streams copied byte-for-byte — nothing re-encoded.');

    // self-check: re-parse the output header
    checkAbort();
    onStep('Verifying output…', 95);
    const check = await analyse(blob);
    const expectTracks = info.tracks.length - tidy.dropped + (tc ? 1 : 0);
    const smoothOk = method !== 'smooth' || (check.info.video && info.video &&
      check.info.video.samples === info.video.samples &&
      Math.abs(check.info.fps - info.fps / smoothDiv) < Math.max(1, info.fps / smoothDiv * 0.05));
    if ((!tiktok && !check.info.fastStart) || check.info.tracks.length !== expectTracks || (tiktok && !o.keepDuration && !check.info.tiktokMode) || (pad && check.info.patch !== (method === 'lift4' ? 'lift4' : 'frames')) || !smoothOk) throw new EngineError('verify', 'Verification failed — the original file was left untouched.');

    return { blob, info, after: check.info, log, defragmented, methodUsed: method, fallback, smoothDiv: smoothDiv || undefined, ms: performance.now() - t0 };
  }

  function cost(info) {
    const short = Math.min(info.width || 0, info.height || 0) || 1080;
    const fps = info.fps || 30;
    const r = short <= 720 ? 2 : short <= 1080 ? 3 : short <= 1440 ? 5 : 8;
    const f = fps <= 31 ? 1 : fps <= 61 ? 3 : 8;
    return r + f;
  }

  class EngineError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  window.RaiseEngine = { analyse: (f) => analyse(f).then((r) => r.info), patch, cost, EngineError };
})();
