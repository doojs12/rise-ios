/* Rise Smart Compress — makes heavy videos light without changing what they are: the same codec
   (HEVC stays HEVC when the device can encode it), the same resolution, a steady frame rate, and a
   bitrate aimed at ~100 MB but never below a quality floor for that resolution, so the picture looks
   the same and plays without freezing. Uses the device's own hardware codecs (WebCodecs); the audio
   (AAC) is copied as is. Nothing leaves the device.

   RiseConvert.needs(info)              → reasons this file should be compressed ([] = fine as is)
   RiseConvert.plan(info)               → { mbps, estMB } what compressing would produce
   RiseConvert.supported()              → whether this browser can compress at all
   RiseConvert.convert(file, opts, cb)  → { blob, … } ; cb(stepText, percent) */
(function () {
  'use strict';

  const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const i32 = (b, o) => (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
  const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
  const hex2 = (n) => n.toString(16).padStart(2, '0');
  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'dinf']);
  const read = async (blob, start, len) => new Uint8Array(await blob.slice(start, start + len).arrayBuffer());

  class ConvertError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  /* ── how light a video can get before it starts to look worse ───────── */
  // HEVC bitrate (Mbps) that keeps the picture visually identical, by resolution and frame rate — the
  // compressed file is made at this rate (never above the original's), so the size drop depends on how
  // heavy the original is, not on a fixed target; H.264 needs ~1.6×
  const FLOOR = { 2160: [22, 32, 48], 1440: [14, 20, 30], 1080: [9, 13, 20], 720: [5, 8, 12] };
  function floorMbps(short, fps, hevc) {
    const row = FLOOR[short >= 2000 ? 2160 : short >= 1400 ? 1440 : short >= 1000 ? 1080 : 720];
    const m = row[fps > 90 ? 2 : fps > 45 ? 1 : 0];
    return hevc ? m : m * 1.6;
  }
  // the picture size as stored (what gets encoded), not the display size, which can be stretched
  const dims = (info) => [(info.video && info.video.codedWidth) || info.width || 1920, (info.video && info.video.codedHeight) || info.height || 1080];
  const steadyFps = (fps) => (fps > 90 ? 120 : fps > 45 ? 60 : 30);
  function plan(info, hevc = true) {
    const [w, h] = dims(info);
    const short = Math.min(w, h), fps = steadyFps(info.fps || 30), sec = Math.max(1, info.duration || 1);
    const src = (info.video && info.video.bitrate ? info.video.bitrate : info.bitrate || 0) / 1e6;
    const mbps = Math.min(src ? src * 0.92 : Infinity, floorMbps(short, fps, hevc));
    // VBR encoders land ~10% over the asked rate; the estimate says so, so it is never optimistic
    return { mbps: Math.round(mbps * 10) / 10, estMB: Math.max(1, Math.round((mbps * 1.1 + 0.3) * sec / 8)), codec: hevc ? 'HEVC' : 'H.264' };
  }
  // audio this tool can carry over: AAC (iPhone "spatial audio" APAC files usually have an AAC track beside it)
  const hasAac = (info) => !info.tracks || !info.tracks.some((t) => t.kind === 'soun') || info.tracks.some((t) => t.kind === 'soun' && t.codec === 'mp4a');
  // worth compressing: at least 30% lighter (big files) or an uneven frame rate to fix
  function needs(info, p) {
    const r = [];
    if (!info || !info.video || !hasAac(info)) return r;
    p = p || plan(info);
    if (info.size > 40 * 1048576 && p.estMB < info.size / 1048576 * 0.7) r.push('size');
    if (info.vfr) r.push('vfr');
    return r;
  }
  // which codec this device can really write at this size and frame rate, and what that would weigh
  async function prepare(info) {
    if (!supported()) return null;
    const [w, h] = dims(info), short = Math.min(w, h), long = Math.max(w, h);
    const fps = steadyFps(info.fps || 30);
    const enc = await pickEncoder(short, long, fps, (h) => plan(info, h).mbps * 1e6, true).catch(() => null);
    if (!enc) return null;
    const p = plan(info, enc.kind === 'hevc');
    return Object.assign(p, { reasons: needs(info, p) });
  }
  const supported = () => typeof VideoDecoder === 'function' && typeof VideoEncoder === 'function' && typeof Mp4Muxer === 'object';

  /* ── demux: sample tables of the video and audio tracks ─────────────── */
  function tree(buf, start, end) {
    const out = [];
    for (let p = start; p + 8 <= end;) {
      let size = u32(buf, p); const type = fourcc(buf, p + 4); let hdr = 8;
      if (size === 1) { size = u64(buf, p + 8); hdr = 16; } else if (size === 0) size = end - p;
      if (size < hdr || p + size > end) break;
      const n = { type, start: p, end: p + size, body: p + hdr };
      if (CONTAINERS.has(type)) n.kids = tree(buf, p + hdr, p + size);
      out.push(n); p += size;
    }
    return out;
  }
  const kid = (n, t) => n && n.kids && n.kids.find((k) => k.type === t);
  const at = (n, ...ts) => ts.reduce((a, t) => kid(a, t), n);

  async function demux(file) {
    let pos = 0, moov = null;
    while (pos + 8 <= file.size) {
      const h = await read(file, pos, 16);
      let size = u32(h, 0); const type = fourcc(h, 4);
      if (size === 1) size = u64(h, 8); else if (size === 0) size = file.size - pos;
      if (size < 8) throw new ConvertError('broken', 'Damaged file.');
      if (type === 'moov') { moov = await read(file, pos, size); break; }
      pos += size;
    }
    if (!moov) throw new ConvertError('nomoov', 'This file has no movie header.');
    const root = tree(moov, 8, moov.length);
    const tracks = root.filter((n) => n.type === 'trak').map((trak) => track(moov, trak)).filter(Boolean);
    const sound = tracks.filter((t) => t.kind === 'soun');
    return { video: tracks.find((t) => t.kind === 'vide'), audio: sound.find((t) => t.codec === 'mp4a' && t.asc) || sound[0] };
  }

  function track(b, trak) {
    const hdlr = at(trak, 'mdia', 'hdlr'), mdhd = at(trak, 'mdia', 'mdhd'), stbl = at(trak, 'mdia', 'minf', 'stbl');
    if (!hdlr || !mdhd || !stbl) return null;
    const kind = fourcc(b, hdlr.body + 8);
    if (kind !== 'vide' && kind !== 'soun') return null;
    const md = mdhd.body, timescale = b[md] === 1 ? u32(b, md + 20) : u32(b, md + 12);

    // rotation from the track matrix (portrait phone videos are stored landscape + rotated)
    const tk = kid(trak, 'tkhd'); let rotation = 0;
    if (tk) {
      const m = tk.body + (b[tk.body] === 1 ? 52 : 40);
      const a = i32(b, m), c = i32(b, m + 4);
      rotation = ((Math.round(Math.atan2(c, a) * 180 / Math.PI) % 360) + 360) % 360;
    }

    // sample entry
    const stsd = kid(stbl, 'stsd'), e = stsd.body + 8, codec = fourcc(b, e + 4);
    const t = { kind, timescale, rotation, codec };
    if (kind === 'vide') {
      t.width = (b[e + 32] << 8) | b[e + 33]; t.height = (b[e + 34] << 8) | b[e + 35];
      const kids = tree(b, e + 86, u32(b, e) + e);
      const cfg = kids.find((k) => k.type === 'avcC' || k.type === 'hvcC');
      if (cfg) { t.cfgType = cfg.type; t.description = b.slice(cfg.body, cfg.end); }
    } else {
      t.channels = (b[e + 24] << 8) | b[e + 25]; t.sampleRate = u32(b, e + 32) >>> 16;
      // QuickTime sound entries v1/v2 carry extra fields, and may wrap esds in a 'wave' box
      const ver = (b[e + 16] << 8) | b[e + 17], first = e + (ver === 1 ? 52 : ver === 2 ? 72 : 36);
      if (ver === 2) { t.channels = u32(b, e + 40); const d = new DataView(b.buffer, b.byteOffset + e + 32, 8); t.sampleRate = Math.round(d.getFloat64(0)); }
      const kids = tree(b, first, u32(b, e) + e);
      const wave = kids.find((k) => k.type === 'wave');
      const esds = kids.find((k) => k.type === 'esds') || (wave && tree(b, wave.body, wave.end).find((k) => k.type === 'esds'));
      if (esds) t.asc = asc(b, esds.body + 4, esds.end);
    }

    // sample tables → one entry per sample: file offset, size, decode/present time, keyframe
    const tbl = (n) => kid(stbl, n);
    const sz = tbl('stsz'), fixed = u32(b, sz.body + 4), count = u32(b, sz.body + 8);
    const sizes = new Array(count); for (let i = 0; i < count; i++) sizes[i] = fixed || u32(b, sz.body + 12 + i * 4);
    const co = tbl('stco') || tbl('co64'), wide = co.type === 'co64', nChunks = u32(b, co.body + 4);
    const chunkOff = new Array(nChunks); for (let i = 0; i < nChunks; i++) chunkOff[i] = wide ? u64(b, co.body + 8 + i * 8) : u32(b, co.body + 8 + i * 4);
    const sc = tbl('stsc'), nsc = u32(b, sc.body + 4), runs = [];
    for (let i = 0; i < nsc; i++) runs.push([u32(b, sc.body + 8 + i * 12) - 1, u32(b, sc.body + 12 + i * 12)]);
    const st = tbl('stts'), nst = u32(b, st.body + 4);
    const ct = tbl('ctts'), ctV1 = ct && b[ct.body] === 1, nct = ct ? u32(b, ct.body + 4) : 0;
    const ss = tbl('stss'), keys = ss ? new Set(Array.from({ length: u32(b, ss.body + 4) }, (_, i) => u32(b, ss.body + 8 + i * 4) - 1)) : null;

    // stts covers only the real frames (padding a patched file carries is left out)
    let real = 0; for (let i = 0; i < nst; i++) real += u32(b, st.body + 8 + i * 8);
    const n = Math.min(count, real);
    const samples = new Array(n);
    let s = 0, dts = 0, sttsI = 0, sttsLeft = nst ? u32(b, st.body + 8) : 0, cttsI = 0, cttsLeft = nct ? u32(b, ct.body + 8) : 0;
    for (let r = 0; r < runs.length && s < n; r++) {
      const [first, per] = runs[r], last = r + 1 < runs.length ? runs[r + 1][0] : nChunks;
      for (let c = first; c < last && s < n; c++) {
        let off = chunkOff[c];
        for (let k = 0; k < per && s < n; k++, s++) {
          while (sttsLeft === 0 && sttsI + 1 < nst) { sttsI++; sttsLeft = u32(b, st.body + 8 + sttsI * 8); }
          const delta = u32(b, st.body + 12 + sttsI * 8); sttsLeft--;
          let cto = 0;
          if (ct) {
            while (cttsLeft === 0 && cttsI + 1 < nct) { cttsI++; cttsLeft = u32(b, ct.body + 8 + cttsI * 8); }
            cto = ctV1 ? i32(b, ct.body + 12 + cttsI * 8) : u32(b, ct.body + 12 + cttsI * 8); cttsLeft--;
          }
          samples[s] = { off, size: sizes[s], dts, cts: dts + cto, dur: delta, key: keys ? keys.has(s) : true };
          off += sizes[s]; dts += delta;
        }
      }
    }
    t.samples = samples.filter(Boolean);
    t.duration = dts / timescale;
    return t;
  }

  // AudioSpecificConfig: the DecoderSpecificInfo (tag 5) inside esds
  function asc(b, p, end) {
    const len = (q) => { let l = 0, i = 0; for (; i < 4; i++) { const c = b[q + i]; l = (l << 7) | (c & 127); if (!(c & 128)) break; } return [l, i + 1]; };
    while (p < end) {
      const tag = b[p], [l, n] = len(p + 1), body = p + 1 + n;
      if (tag === 3) { p = body + 3; const flags = b[body + 2]; if (flags & 128) p += 2; if (flags & 64) p += 1 + b[p]; if (flags & 32) p += 2; continue; }
      if (tag === 4) { p = body + 13; continue; }
      if (tag === 5) return b.slice(body, body + l);
      p = body + l;
    }
    return null;
  }

  // WebCodecs codec strings from the decoder configuration records
  function codecString(t) {
    const d = t.description;
    if (t.cfgType === 'avcC') return `avc1.${hex2(d[1])}${hex2(d[2])}${hex2(d[3])}`;
    if (t.cfgType === 'hvcC') {
      const space = ['', 'A', 'B', 'C'][d[1] >> 6], tier = (d[1] >> 5) & 1 ? 'H' : 'L', idc = d[1] & 31;
      let flags = u32(d, 2), rev = 0; for (let i = 0; i < 32; i++) { rev = (rev << 1) | (flags & 1); flags >>>= 1; }
      const cons = Array.from(d.slice(6, 12)); while (cons.length && cons[cons.length - 1] === 0) cons.pop();
      const tag = t.codec === 'hev1' || t.codec === 'dvhe' ? 'hev1' : 'hvc1'; // Dolby Vision decodes through its HEVC base layer
      return [tag, `${space}${idc}`, (rev >>> 0).toString(16).toUpperCase(), `${tier}${d[12]}`, ...cons.map((c) => c.toString(16).toUpperCase())].join('.');
    }
    return null;
  }

  /* the muxer writes forward, then goes back once to fix the media header: keep pieces, patch in place */
  function pieces() {
    const parts = []; let end = 0;
    return {
      write(data, pos) {
        data = data.slice();
        if (pos === end) { parts.push({ pos, data }); end += data.length; return; }
        for (const p of parts) {
          const a = Math.max(pos, p.pos), b = Math.min(pos + data.length, p.pos + p.data.length);
          if (a < b) p.data.set(data.subarray(a - pos, b - pos), a - p.pos);
        }
        if (pos + data.length > end) { const from = Math.max(end, pos); parts.push({ pos: from, data: data.subarray(from - pos) }); end = pos + data.length; }
      },
      blob: () => new Blob(parts.map((p) => p.data), { type: 'video/mp4' })
    };
  }

  /* ── convert ─────────────────────────────────────────────────────────── */
  // HEVC first (same as iPhone), H.264 when the device can't encode HEVC
  const HEVC = ['hvc1.1.6.L186.B0', 'hvc1.1.6.L183.B0', 'hvc1.1.6.L156.B0', 'hvc1.1.6.L153.B0', 'hvc1.1.6.L150.B0', 'hvc1.1.6.L123.B0'];
  const AVC = ['avc1.64003e', 'avc1.64003c', 'avc1.640034', 'avc1.640033', 'avc1.640032', 'avc1.4d0033', 'avc1.4d0032', 'avc1.640028', 'avc1.42e032'];
  // fixedRate: hold the encoder to the asked bitrate (Enhance — the file must never come out lighter than the original)
  async function pickEncoder(width, height, fps, bitrateFor, preferHevc, fixedRate) {
    const lists = preferHevc ? [['hevc', HEVC], ['avc', AVC]] : [['avc', AVC], ['hevc', HEVC]];
    // the frame rate given to the encoder is only a hint: some graphics chips refuse "120" but encode 120 fps
    // footage fine when told 60, so lower hints are tried before giving up on the hardware encoder
    const hints = [...new Set([fps, 60, 30].filter((f) => f <= fps))];
    for (const [kind, codecs] of lists) {
      for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) for (const hint of hints) for (const codec of codecs) {
        {
          // the encoder budgets bits per frame from the hint, so a lower hint is offset to keep the real rate
          const cfg = { codec, width, height, bitrate: Math.round(bitrateFor(kind === 'hevc') * hint / fps), framerate: hint, hardwareAcceleration, bitrateMode: fixedRate || kind !== 'hevc' ? 'constant' : 'variable', latencyMode: 'quality' };
          if (kind === 'avc') cfg.avc = { format: 'avc' }; else cfg.hevc = { format: 'hevc' };
          try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) return { kind, config: s.config }; } catch { /* try the next one */ }
          if (fixedRate) { // some chips only do variable rate: then ask for more, so the result still isn't lighter
            const alt = Object.assign({}, cfg, { bitrateMode: 'variable', bitrate: Math.min(250e6, Math.round(cfg.bitrate * 1.5)) });
            try { const s = await VideoEncoder.isConfigSupported(alt); if (s.supported) return { kind, config: s.config }; } catch { /* next */ }
          }
        }
      }
    }
    return null;
  }

  async function convert(file, opts = {}, onStep = () => {}) {
    if (!supported()) throw new ConvertError('unsupported', 'This browser cannot convert videos. Use Safari on iPhone (iOS 16.4+) or Chrome on a computer.');
    const t0 = performance.now();
    onStep('Reading video…', 2);
    const { video: v, audio: a } = await demux(file);
    if (!v || !v.samples.length || !v.description) throw new ConvertError('novideo', 'No readable video track in this file.');

    // output: the same resolution (rotation applied, even numbers), a steady 30 or 60 fps
    const turned = v.rotation === 90 || v.rotation === 270;
    const srcW = turned ? v.height : v.width, srcH = turned ? v.width : v.height;
    const scale = opts.maxShort ? Math.min(1, opts.maxShort / Math.min(srcW, srcH)) : 1;
    const outW = Math.round(srcW * scale / 2) * 2, outH = Math.round(srcH * scale / 2) * 2;
    const srcFps = v.samples.length / Math.max(0.1, v.duration);
    const fps = steadyFps(srcFps);                                 // 30, 60 or 120 — kept, only made steady
    const vBytes = v.samples.reduce((n, s) => n + s.size, 0);
    const brief = { width: outW, height: outH, fps, duration: v.duration, video: { bitrate: vBytes * 8 / Math.max(0.1, v.duration) } };
    // Enhance never compresses: the new file gets at least the original's bitrate (and never less than
    // 1.5× the quality floor), so every improvement survives the encode
    const srcBps = brief.video.bitrate;
    const bitrateFor = (hevc) => opts.bitrate || (opts.enhance
      ? Math.min(200e6, Math.max(srcBps * 1.1 * (hevc === (v.cfgType === 'hvcC') ? 1 : 1.6), floorMbps(Math.min(outW, outH), fps, hevc) * 1.5e6))
      : plan(brief, hevc).mbps * 1e6);

    const decCfg = { codec: codecString(v), description: v.description, codedWidth: v.width, codedHeight: v.height, hardwareAcceleration: 'prefer-hardware' };
    let ok = false;
    try { ok = (await VideoDecoder.isConfigSupported(decCfg)).supported; } catch {}
    if (!ok) { decCfg.hardwareAcceleration = 'no-preference'; try { ok = (await VideoDecoder.isConfigSupported(decCfg)).supported; } catch {} }
    if (!ok) throw new ConvertError('decode', v.cfgType === 'hvcC'
      ? 'This browser cannot read HEVC video. Open Rise in Safari on iPhone/Mac, or Chrome on a recent computer.'
      : 'This browser cannot read this video format.');
    // keep the codec the video came in (HEVC stays HEVC, H.264 stays H.264)
    const enc = await pickEncoder(outW, outH, fps, bitrateFor, opts.enhance ? v.cfgType === 'hvcC' : opts.codec !== 'avc', !!opts.enhance);
    if (!enc) throw new ConvertError('encode', 'This device cannot compress video in the browser.');
    const encCfg = enc.config, bitrate = Math.round(encCfg.bitrate * fps / (encCfg.framerate || fps)); // the real rate

    const useAudio = a && a.asc && a.codec === 'mp4a' && a.samples.length;
    // the output is collected in 8 MB pieces: no single growing buffer, so phones keep enough memory
    const sink = pieces();
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.StreamTarget({ onData: sink.write, chunked: true, chunkSize: 8 * 1024 * 1024 }),
      // no frameRate here: the muxer then uses a fine clock (57600/s) like editor exports, which the TikTok fix relies on
      video: { codec: enc.kind, width: outW, height: outH },
      audio: useAudio ? { codec: 'aac', numberOfChannels: a.channels || 2, sampleRate: a.sampleRate || 48000 } : undefined,
      fastStart: false,
      firstTimestampBehavior: 'offset'
    });

    // audio is copied as is, interleaved behind the video as it is written
    let ai = 0;
    const audioMeta = useAudio ? { decoderConfig: { codec: 'mp4a.40.2', numberOfChannels: a.channels || 2, sampleRate: a.sampleRate || 48000, description: a.asc } } : null;
    async function audioUntil(us) {
      if (!useAudio) return;
      while (ai < a.samples.length) {
        const s = a.samples[ai], ts = Math.round(s.dts / a.timescale * 1e6);
        if (ts > us) break;
        muxer.addAudioChunkRaw(await read(file, s.off, s.size), 'key', ts, Math.round(s.dur / a.timescale * 1e6), ai === 0 ? audioMeta : undefined);
        ai++;
      }
    }

    // canvas does the scaling and the rotation — through Rise Enhance's graphics-chip passes when asked
    const look = opts.enhance && window.RiseEnhance ? RiseEnhance.create(outW, outH) : null;
    const canvas = look ? look.canvas : typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(outW, outH) : Object.assign(document.createElement('canvas'), { width: outW, height: outH });
    const ctx = look ? null : canvas.getContext('2d', { alpha: false });
    if (ctx) ctx.imageSmoothingQuality = 'high';

    let failed = null, encoded = 0, written = 0, lastTs = -1;
    const total = v.samples.length, frameUs = 1e6 / fps;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => { pending.push([chunk, meta]); },
      error: (e) => { failed = failed || e; }
    });
    const pending = [];
    encoder.configure(encCfg);

    const decoder = new VideoDecoder({
      output: (frame) => {
        try {
          // constant frame rate: frames land on a steady clock; a frame that would repeat a slot is dropped
          const ts = Math.round(frame.timestamp / frameUs) * frameUs;
          if (ts <= lastTs) { frame.close(); return; }
          lastTs = ts;
          if (look) look.draw(frame, v.rotation, opts.enhance);
          else {
            ctx.save();
            if (v.rotation) { ctx.translate(outW / 2, outH / 2); ctx.rotate(v.rotation * Math.PI / 180); const w = turned ? outH : outW, h = turned ? outW : outH; ctx.drawImage(frame, -w / 2, -h / 2, w, h); }
            else ctx.drawImage(frame, 0, 0, outW, outH);
            ctx.restore();
          }
          frame.close();
          const out = new VideoFrame(canvas, { timestamp: ts, duration: frameUs });
          encoder.encode(out, { keyFrame: encoded % (fps * 2) === 0 });
          out.close();
          encoded++;
        } catch (e) { failed = failed || e; frame.close(); }
      },
      error: (e) => { failed = failed || e; }
    });
    decoder.configure(decCfg);

    let outBytes = 0, outUs = 0;
    const flushOut = async () => {
      while (pending.length) {
        const [chunk, meta] = pending.shift();
        outBytes += chunk.byteLength; outUs = chunk.timestamp;
        await audioUntil(chunk.timestamp);
        muxer.addVideoChunk(chunk, meta);
        written++;
      }
    };
    const breathe = () => new Promise((r) => setTimeout(r, 0));

    // decode order = file order; the first frame must be a keyframe
    // whatever happens below, the hardware codecs are closed so a failed run
    // never leaves the phone's encoder/decoder (and its memory) hanging
    let started = false;
    try {
    for (let i = 0; i < total; i++) {
      if (opts.signal && opts.signal.aborted) throw new ConvertError('aborted', 'Processing was cancelled — your original file was left untouched.');
      if (failed) break;
      const s = v.samples[i];
      if (!started && !s.key) continue;
      started = true;
      const data = await read(file, s.off, s.size);
      decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.cts / v.timescale * 1e6), duration: Math.round(s.dur / v.timescale * 1e6), data }));
      while (!failed && (decoder.decodeQueueSize > 8 || encoder.encodeQueueSize > 8)) await breathe();
      await flushOut();
      if (i % 15 === 0) onStep(`Converting · frame ${i + 1} of ${total}`, 4 + Math.round(i / total * 86));
      // after ~2 s of video, project the final size; if it won't be lighter, stop now instead of wasting minutes
      if (opts.maxBytes && outUs > 2e6 && i % 30 === 0 && outBytes / outUs * v.duration * 1e6 > opts.maxBytes) {
        try { decoder.close(); encoder.close(); } catch {}
        throw new ConvertError('nosave', 'This video is already efficient.');
      }
    }
    if (!failed) await decoder.flush().catch((e) => { failed = failed || e; });
    if (!failed) await encoder.flush().catch((e) => { failed = failed || e; });
    await flushOut();
    } finally {
      try { decoder.close(); } catch {}
      try { encoder.close(); } catch {}
      pending.length = 0;
    }
    if (failed) throw new ConvertError('codec', 'Converting stopped: ' + (failed.message || failed));
    if (!written) throw new ConvertError('empty', 'No frames could be converted.');

    onStep('Finishing file…', 92);
    await audioUntil(Infinity);
    muxer.finalize();
    const blob = sink.blob();
    return { blob, codec: enc.kind === 'hevc' ? 'HEVC' : 'H.264', width: outW, height: outH, fps, bitrate: Math.round(bitrate), frames: written, audio: !!useAudio, ms: performance.now() - t0 };
  }

  /* ── Rise Smooth ─────────────────────────────────────────────────────────
     A Prism file is served to viewers as it is, so a 90 Mbps export streams at 90 Mbps and freezes on most
     phones. Smooth re-saves only the heavy ones at a rate phones stream easily, and changes nothing else:
     the decoded frames go straight back into the encoder (no canvas, so no colour conversion), with their
     own timestamps (every frame kept, the same frame rate), the same size, codec and rotation flag, and the
     sound copied as is. A quality check on decoded frames hands back the original if anything slipped. */
  // the rate (Mbps, H.264) that streams smoothly yet looks the same at this size and frame rate; HEVC needs ~70%
  const SMOOTH = { 2160: [25, 35, 50], 1440: [18, 25, 35], 1080: [14, 20, 28], 720: [8, 10, 14] };
  function smoothMbps(short, fps, hevc) {
    const row = SMOOTH[short >= 2000 ? 2160 : short >= 1400 ? 1440 : short >= 1000 ? 1080 : 720];
    const m = row[fps > 90 ? 2 : fps > 45 ? 1 : 0];
    return hevc ? Math.round(m * 0.7) : m;
  }
  // what Smooth would do with this file: null when it streams fine already or can't be done safely
  function smoothPlan(info) {
    if (!info || !info.video || !supported()) return null;
    const hevc = info.videoCodec === 'HEVC';
    if (!hevc && info.videoCodec !== 'H.264') return null;
    if (info.hdr) return null;                 // HDR needs a 10-bit path phones don't all have: never risk the colours
    if (!hasAac(info)) return null;
    const [w, h] = dims(info), short = Math.min(w, h);
    const src = (info.video.bitrate || info.bitrate || 0) / 1e6;
    const mbps = smoothMbps(short, info.fps || 30, hevc);
    if (!src || src < mbps * 1.5) return null;  // not heavy enough to stutter
    return { from: Math.round(src), mbps, estMB: Math.max(1, Math.round((mbps * 1.08 + 0.3) * Math.max(1, info.duration || 1) / 8)) };
  }

  // the user's own choice: how hard to compress and what size to come out at (upscale)
  // level: 'light' ≈ visually lossless, 'balanced' = the smooth rate, 'strong' = smallest that still looks clean
  const LEVEL = { light: 1.6, balanced: 1, strong: 0.65 };
  const UPS = [1080, 1440, 2160];
  function tunePlan(info, level, outShort) {
    if (!info || !info.video || !supported() || info.hdr || !hasAac(info)) return null;
    const hevc = info.videoCodec === 'HEVC';
    if (!hevc && info.videoCodec !== 'H.264') return null;
    const [w, h] = dims(info), short = Math.min(w, h), long = Math.max(w, h);
    const up = outShort && outShort > short ? outShort : 0;
    const os = up || short, ol = Math.round(long * os / short / 2) * 2;
    if (!LEVEL[level] && !up) return null;
    const src = (info.video.bitrate || info.bitrate || 0) / 1e6;
    const area = (os / short) * (os / short);
    let mbps;
    if (!LEVEL[level]) {
      // upscale with compression Off: the bigger picture is saved generously — at least the original's rate grown
      // with the picture area, and twice the smooth rate — so nothing is squeezed
      mbps = Math.min(150, Math.max(smoothMbps(os, info.fps || 30, hevc) * 2, src * area));
    } else {
      mbps = smoothMbps(os, info.fps || 30, hevc) * LEVEL[level];
      if (!up && src) mbps = Math.min(mbps, src * 0.92);  // never heavier than the original at the same size
      // an upscale adds pixels, not detail: the rate grows with the picture area at most, so the file stays light
      if (up && src) mbps = Math.min(mbps, src * area * 1.1);
    }
    mbps = Math.round(mbps * 10) / 10;
    return { mbps, outShort: os, outLong: ol, up: !!up, from: Math.round(src), estMB: Math.max(1, Math.round((mbps * 1.08 + 0.3) * Math.max(1, info.duration || 1) / 8)) };
  }
  const upsFor = (info) => { const [w, h] = dims(info); return UPS.filter((s) => s > Math.min(w, h) * 1.05); };

  // luma PSNR of two frames drawn at the same small size (both go through the same canvas, so it is fair)
  function psnr(a, b) {
    let se = 0; const n = a.length / 4;
    for (let i = 0; i < a.length; i += 4) {
      const ya = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2], yb = 0.299 * b[i] + 0.587 * b[i + 1] + 0.114 * b[i + 2];
      se += (ya - yb) * (ya - yb);
    }
    const mse = se / n; return mse < 1e-6 ? 99 : 10 * Math.log10(65025 / mse);
  }
  // the frame shown at `sec` (counted from the track's first frame, so two files line up frame for frame)
  async function frameNear(file, sec) {
    const { video: v } = await demux(file);
    const c0 = Math.min(...v.samples.map((s) => s.cts)), want = c0 + sec * v.timescale;
    let j = 0; for (let i = 0; i < v.samples.length; i++) if (Math.abs(v.samples[i].cts - want) < Math.abs(v.samples[j].cts - want)) j = i;
    let k = j; while (k > 0 && !v.samples[k].key) k--;
    let best = null, err = null; const wantUs = want / v.timescale * 1e6;
    const dec = new VideoDecoder({
      output: (f) => { if (!best || Math.abs(f.timestamp - wantUs) < Math.abs(best.timestamp - wantUs)) { if (best) best.close(); best = f; } else f.close(); },
      error: (e) => { err = e; }
    });
    dec.configure({ codec: codecString(v), description: v.description, codedWidth: v.width, codedHeight: v.height });
    for (let i = k; i <= Math.min(j + 8, v.samples.length - 1); i++) {
      const s = v.samples[i];
      dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.cts / v.timescale * 1e6), data: await read(file, s.off, s.size) }));
    }
    await dec.flush().catch((e) => { err = err || e; });
    dec.close();
    if (!best) throw err || new ConvertError('decode', 'This browser cannot read this video.');
    return best;
  }
  async function pixels(file, sec) {
    const frame = await frameNear(file, sec);
    const w = 320, h = Math.max(2, Math.round(320 * frame.displayHeight / frame.displayWidth));
    const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(frame, 0, 0, w, h); frame.close();
    return x.getImageData(0, 0, w, h).data;
  }

  async function smooth(file, opts = {}, onStep = () => {}) {
    if (!supported()) throw new ConvertError('unsupported', 'This browser cannot re-save video.');
    const t0 = performance.now();
    onStep('Smooth · reading video…', 2);
    const { video: v, audio: a } = await demux(file);
    if (!v || !v.samples.length || !v.description) throw new ConvertError('novideo', 'No readable video track in this file.');
    const hevc = v.cfgType === 'hvcC';
    const srcFps = v.samples.length / Math.max(0.1, v.duration);
    const vBytes = v.samples.reduce((n, s) => n + s.size, 0);
    const target = (opts.mbps || smoothMbps(Math.min(v.width, v.height), srcFps, hevc)) * 1e6;
    // upscale: the frame as stored is scaled on the graphics chip (linear + a light contrast-adaptive sharpen,
    // the colour look left neutral); without upscale the decoded frame goes straight to the encoder
    const inShort = Math.min(v.width, v.height), up = opts.outShort && opts.outShort > inShort ? opts.outShort / inShort : 0;
    const outW = up ? Math.round(v.width * up / 2) * 2 : v.width, outH = up ? Math.round(v.height * up / 2) * 2 : v.height;
    let scaler = null, look = null;
    if (up) {
      if (window.RiseEnhance && RiseEnhance.supported()) { scaler = RiseEnhance.create(outW, outH); look = RiseEnhance.settings('natural', { color: 0, clarity: 30, smooth: 0 }); }
      else {
        const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(outW, outH) : Object.assign(document.createElement('canvas'), { width: outW, height: outH });
        const x = c.getContext('2d', { alpha: false }); x.imageSmoothingQuality = 'high';
        scaler = { canvas: c, draw: (f) => x.drawImage(f, 0, 0, outW, outH) };
      }
    }

    const decCfg = { codec: codecString(v), description: v.description, codedWidth: v.width, codedHeight: v.height, hardwareAcceleration: 'prefer-hardware' };
    let ok = false;
    try { ok = (await VideoDecoder.isConfigSupported(decCfg)).supported; } catch {}
    if (!ok) { decCfg.hardwareAcceleration = 'no-preference'; try { ok = (await VideoDecoder.isConfigSupported(decCfg)).supported; } catch {} }
    if (!ok) throw new ConvertError('decode', 'This browser cannot read this video.');

    // the same codec as the original, at the frame size as stored (the rotation stays a flag in the file)
    const fpsHint = Math.round(srcFps);
    let encCfg = null;
    const hints = [...new Set([fpsHint, 60, 30].filter((f) => f <= fpsHint))];
    search: for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) for (const hint of hints) for (const mode of ['variable', 'constant']) for (const codec of hevc ? HEVC : AVC) {
      const cfg = { codec, width: outW, height: outH, bitrate: Math.round(target * hint / srcFps), framerate: hint, hardwareAcceleration, bitrateMode: mode, latencyMode: 'quality' };
      if (hevc) cfg.hevc = { format: 'hevc' }; else cfg.avc = { format: 'avc' };
      try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) { encCfg = s.config; break search; } } catch { /* next */ }
    }
    if (!encCfg) throw new ConvertError('encode', 'This device cannot re-save this video.');

    const useAudio = a && a.asc && a.codec === 'mp4a' && a.samples.length;
    const sink = pieces();
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.StreamTarget({ onData: sink.write, chunked: true, chunkSize: 8 * 1024 * 1024 }),
      video: { codec: hevc ? 'hevc' : 'avc', width: outW, height: outH, rotation: [0, 90, 180, 270].includes(v.rotation) ? v.rotation : 0 },
      audio: useAudio ? { codec: 'aac', numberOfChannels: a.channels || 2, sampleRate: a.sampleRate || 48000 } : undefined,
      fastStart: false,
      firstTimestampBehavior: 'offset'
    });
    let ai = 0;
    const audioMeta = useAudio ? { decoderConfig: { codec: 'mp4a.40.2', numberOfChannels: a.channels || 2, sampleRate: a.sampleRate || 48000, description: a.asc } } : null;
    async function audioUntil(us) {
      if (!useAudio) return;
      while (ai < a.samples.length) {
        const s = a.samples[ai], ts = Math.round(s.dts / a.timescale * 1e6);
        if (ts > us) break;
        muxer.addAudioChunkRaw(await read(file, s.off, s.size), 'key', ts, Math.round(s.dur / a.timescale * 1e6), ai === 0 ? audioMeta : undefined);
        ai++;
      }
    }

    let failed = null, written = 0, nextKey = 0, srcCS = null;
    const pending = [];
    const encoder = new VideoEncoder({ output: (chunk, meta) => pending.push([chunk, meta]), error: (e) => { failed = failed || e; } });
    encoder.configure(encCfg);
    const decoder = new VideoDecoder({
      output: (frame) => {
        // straight through: same pixels, same colour description, same timestamp; a keyframe every ~1 s so
        // playback starts and seeks fast
        try {
          const key = frame.timestamp >= nextKey; if (key) nextKey = frame.timestamp + 1e6;
          if (!srcCS && frame.colorSpace) srcCS = frame.colorSpace.toJSON();
          if (scaler) {
            scaler.draw(frame, 0, look);
            const big = new VideoFrame(scaler.canvas, { timestamp: frame.timestamp, duration: frame.duration || undefined });
            encoder.encode(big, { keyFrame: key }); big.close();
          } else encoder.encode(frame, { keyFrame: key });
        } catch (e) { failed = failed || e; }
        frame.close();
      },
      error: (e) => { failed = failed || e; }
    });
    decoder.configure(decCfg);

    const flushOut = async () => {
      while (pending.length) {
        const [chunk, meta] = pending.shift();
        // a scaled frame comes from a canvas, which labels itself sRGB: the file keeps the original's colour label
        if (scaler && meta && meta.decoderConfig) {
          const cs = srcCS || {};
          meta.decoderConfig.colorSpace = { primaries: cs.primaries || 'bt709', transfer: cs.transfer || 'bt709', matrix: cs.matrix || 'bt709', fullRange: !!cs.fullRange };
        }
        await audioUntil(chunk.timestamp); muxer.addVideoChunk(chunk, meta); written++;
      }
    };
    const breathe = () => new Promise((r) => setTimeout(r, 0));
    const total = v.samples.length;
    let started = false;
    try {
    for (let i = 0; i < total; i++) {
      if (failed) break;
      const s = v.samples[i];
      if (!started && !s.key) continue;
      started = true;
      decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.cts / v.timescale * 1e6), duration: Math.round(s.dur / v.timescale * 1e6), data: await read(file, s.off, s.size) }));
      while (!failed && (decoder.decodeQueueSize > 6 || encoder.encodeQueueSize > 6)) await breathe();
      await flushOut();
      if (i % 15 === 0) onStep(`Smooth · frame ${i + 1} of ${total}`, 3 + Math.round(i / total * 80));
    }
    if (!failed) await decoder.flush().catch((e) => { failed = failed || e; });
    if (!failed) await encoder.flush().catch((e) => { failed = failed || e; });
    await flushOut();
    } finally {
      try { decoder.close(); } catch {}
      try { encoder.close(); } catch {}
      pending.length = 0;
    }
    if (failed) throw new ConvertError('codec', 'Smooth stopped: ' + (failed.message || failed));
    if (written < total * 0.98) throw new ConvertError('frames', `Smooth kept only ${written} of ${total} frames.`);
    await audioUntil(Infinity);
    muxer.finalize();
    const blob = sink.blob();

    // keep it only if it is really lighter and looks the same
    onStep('Smooth · checking quality…', 86);
    if (!up && blob.size > vBytes * 0.8) throw new ConvertError('nosave', 'This video is already as light as it can be at this quality.');
    const marks = [0.12, 0.37, 0.62, 0.87].map((f) => f * v.duration);
    const scores = [];
    for (const t of marks) scores.push(psnr(await pixels(file, t), await pixels(blob, t)));
    const avg = scores.reduce((x, y) => x + y, 0) / scores.length, low = Math.min(...scores);
    if (up ? avg < 32 || low < 29 : avg < 38 || low < 34) throw new ConvertError('quality', `Smooth would have lowered quality (${avg.toFixed(1)} dB), so the original is kept.`);
    return { blob, codec: hevc ? 'HEVC' : 'H.264', width: outW, height: outH, up: !!up, fps: Math.round(srcFps * 100) / 100, from: Math.round(vBytes * 8 / v.duration / 1e5) / 10, mbps: Math.round(blob.size * 8 / v.duration / 1e5) / 10, frames: written, psnr: Math.round(avg * 10) / 10, ms: performance.now() - t0 };
  }

  /* Prism Studio: every frame goes through the Studio renderer (assets/studio.js) and is saved again at the same
     size, frame rate and timing, at about the original's own rate (never under it), so the re-save costs no visible quality and the file stays streamable.
     The sound is copied as it is. HDR is refused: the 8-bit canvas path would wash its colours out. The result is
     checked (every frame there, same size, picture still the same video) or the original is kept. */
  const STUDIO_FLOOR = { 2160: 45, 1440: 30, 1080: 20, 720: 12 }; // Mbps, H.264 at 60 fps; HEVC needs ~70%
  async function studio(file, ui, onStep = () => {}) {
    if (!supported() || !window.RiseStudio || !RiseStudio.supported()) throw new ConvertError('unsupported', 'This browser cannot run Prism Studio.');
    const t0 = performance.now();
    onStep('Studio · reading video…', 2);
    const { video: v, audio: a } = await demux(file);
    if (!v || !v.samples.length || !v.description) throw new ConvertError('novideo', 'No readable video track in this file.');
    const hevc = v.cfgType === 'hvcC';
    const srcFps = v.samples.length / Math.max(0.1, v.duration);
    const vBytes = v.samples.reduce((n, s) => n + s.size, 0);
    const srcRate = vBytes * 8 / Math.max(0.1, v.duration);
    // upscale (ui.size = the short side wanted: 1080 / 1440 / 2160) — only ever up, never down
    const inShort = Math.min(v.width, v.height), up = ui.size && ui.size > inShort * 1.05 ? ui.size / inShort : 0;
    const outW = up ? Math.round(v.width * up / 2) * 2 : v.width, outH = up ? Math.round(v.height * up / 2) * 2 : v.height;
    const short = Math.min(outW, outH);
    const floor = STUDIO_FLOOR[short >= 2000 ? 2160 : short >= 1400 ? 1440 : short >= 1000 ? 1080 : 720] * (srcFps > 90 ? 1.5 : srcFps > 45 ? 1 : 0.7) * 1e6;
    const st = RiseStudio.settings(ui, srcFps);
    const fx = RiseStudio.create(outW, outH);
    const area = (outW * outH) / (v.width * v.height);

    const decCfg = { codec: codecString(v), description: v.description, codedWidth: v.width, codedHeight: v.height, hardwareAcceleration: 'prefer-hardware' };
    let ok = false;
    try { ok = (await VideoDecoder.isConfigSupported(decCfg)).supported; } catch {}
    if (!ok) { decCfg.hardwareAcceleration = 'no-preference'; try { ok = (await VideoDecoder.isConfigSupported(decCfg)).supported; } catch {} }
    if (!ok) throw new ConvertError('decode', 'This browser cannot read this video.');

    // the same codec as the original where the device can encode it (else H.264, given more bits), at a rate
    // about the original's own rate and never under the floor for its size — the most each encoder accepts wins
    const fpsHint = Math.round(srcFps);
    const hints = [...new Set([fpsHint, 60, 30].filter((f) => f <= fpsHint))];
    let encCfg = null, outHevc = hevc;
    search: for (const asHevc of hevc ? [true, false] : [false]) {
      // about the original's own rate, never under it (a heavier file only makes phones drop to TikTok's low copy)
      const want = Math.max(srcRate * (asHevc === hevc ? 1.1 : 1.6) * Math.min(area, 2.5), floor * (asHevc ? 0.7 : 1));
      for (const rate of [want, want * 0.75, want * 0.55, Math.min(want, 80e6), Math.min(want, 50e6)]) for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) for (const hint of hints) for (const codec of asHevc ? HEVC : AVC) {
        const cfg = { codec, width: outW, height: outH, bitrate: Math.round(Math.min(rate, 160e6) * hint / srcFps), framerate: hint, hardwareAcceleration, bitrateMode: 'variable', latencyMode: 'quality' };
        if (asHevc) cfg.hevc = { format: 'hevc' }; else cfg.avc = { format: 'avc' };
        try { const s = await VideoEncoder.isConfigSupported(cfg); if (s.supported) { encCfg = s.config; outHevc = asHevc; break search; } } catch { /* next */ }
      }
    }
    if (!encCfg) throw new ConvertError('encode', 'This device cannot save this video.');

    const useAudio = a && a.asc && a.codec === 'mp4a' && a.samples.length;
    const sink = pieces();
    const muxer = new Mp4Muxer.Muxer({
      target: new Mp4Muxer.StreamTarget({ onData: sink.write, chunked: true, chunkSize: 8 * 1024 * 1024 }),
      video: { codec: outHevc ? 'hevc' : 'avc', width: outW, height: outH, rotation: [0, 90, 180, 270].includes(v.rotation) ? v.rotation : 0 },
      audio: useAudio ? { codec: 'aac', numberOfChannels: a.channels || 2, sampleRate: a.sampleRate || 48000 } : undefined,
      fastStart: false,
      firstTimestampBehavior: 'offset'
    });
    let ai = 0;
    const audioMeta = useAudio ? { decoderConfig: { codec: 'mp4a.40.2', numberOfChannels: a.channels || 2, sampleRate: a.sampleRate || 48000, description: a.asc } } : null;
    async function audioUntil(us) {
      if (!useAudio) return;
      while (ai < a.samples.length) {
        const s = a.samples[ai], ts = Math.round(s.dts / a.timescale * 1e6);
        if (ts > us) break;
        muxer.addAudioChunkRaw(await read(file, s.off, s.size), 'key', ts, Math.round(s.dur / a.timescale * 1e6), ai === 0 ? audioMeta : undefined);
        ai++;
      }
    }

    let failed = null, written = 0, nextKey = 0, srcCS = null;
    const pending = [];
    const encoder = new VideoEncoder({ output: (chunk, meta) => pending.push([chunk, meta]), error: (e) => { failed = failed || e; } });
    encoder.configure(encCfg);
    const decoder = new VideoDecoder({
      output: (frame) => {
        try {
          if (!srcCS && frame.colorSpace) {
            srcCS = frame.colorSpace.toJSON();
            if (srcCS.transfer === 'pq' || srcCS.transfer === 'hlg') throw new ConvertError('hdr', 'HDR video: Studio would wash out its colours, so your original is kept.');
          }
          const key = frame.timestamp >= nextKey; if (key) nextKey = frame.timestamp + 1e6;
          fx.draw(frame, st);
          const out = new VideoFrame(fx.canvas, { timestamp: frame.timestamp, duration: frame.duration || undefined });
          encoder.encode(out, { keyFrame: key }); out.close();
        } catch (e) { failed = failed || e; }
        frame.close();
      },
      error: (e) => { failed = failed || e; }
    });
    decoder.configure(decCfg);

    const flushOut = async () => {
      while (pending.length) {
        const [chunk, meta] = pending.shift();
        // frames come from a canvas, which labels itself sRGB: the file keeps the original's colour label
        if (meta && meta.decoderConfig) {
          const cs = srcCS || {};
          meta.decoderConfig.colorSpace = { primaries: cs.primaries || 'bt709', transfer: cs.transfer || 'bt709', matrix: cs.matrix || 'bt709', fullRange: !!cs.fullRange };
        }
        await audioUntil(chunk.timestamp); muxer.addVideoChunk(chunk, meta); written++;
      }
    };
    const breathe = () => new Promise((r) => setTimeout(r, 0));
    const total = v.samples.length;
    let started = false;
    try {
    for (let i = 0; i < total; i++) {
      if (failed) break;
      const s = v.samples[i];
      if (!started && !s.key) continue;
      started = true;
      decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.cts / v.timescale * 1e6), duration: Math.round(s.dur / v.timescale * 1e6), data: await read(file, s.off, s.size) }));
      while (!failed && (decoder.decodeQueueSize > 6 || encoder.encodeQueueSize > 6)) await breathe();
      await flushOut();
      if (i % 15 === 0) onStep(`Studio · frame ${i + 1} of ${total}`, 3 + Math.round(i / total * 82));
    }
    if (!failed) await decoder.flush().catch((e) => { failed = failed || e; });
    if (!failed) await encoder.flush().catch((e) => { failed = failed || e; });
    await flushOut();
    } finally {
      try { decoder.close(); } catch {}
      try { encoder.close(); } catch {}
      pending.length = 0;
    }
    if (failed) throw failed instanceof ConvertError ? failed : new ConvertError('codec', 'Studio stopped: ' + (failed.message || failed));
    if (written < total * 0.995) throw new ConvertError('frames', `Studio kept only ${written} of ${total} frames, so your original is kept.`);
    await audioUntil(Infinity);
    muxer.finalize();
    const blob = sink.blob();

    // still the same video: the look changes the picture on purpose, so this only catches a broken save
    // (black, green or shifted frames) — a healthy result stays well above it
    onStep('Studio · checking the result…', 88);
    const marks = [0.12, 0.37, 0.62, 0.87].map((f) => f * v.duration), scores = [];
    for (const t of marks) scores.push(psnr(await pixels(file, t), await pixels(blob, t)));
    const low = Math.min(...scores);
    if (low < 20) throw new ConvertError('quality', `Studio's result didn't check out (${low.toFixed(1)} dB), so your original is kept.`);
    return { blob, codec: outHevc ? 'HEVC' : 'H.264', width: outW, height: outH, up: !!up, fps: Math.round(srcFps * 100) / 100, from: Math.round(srcRate / 1e5) / 10, mbps: Math.round(blob.size * 8 / v.duration / 1e5) / 10, frames: written, total, likeness: Math.round(low * 10) / 10, half: fx.half, ms: performance.now() - t0 };
  }

  // a short run of decoded frames ending near `sec`, in presentation order — Studio's preview warms its
  // time-based filters (denoise, motion blur) on them, then shows the last one
  async function framesAt(file, sec = 1, count = 6) {
    const { video: v } = await demux(file);
    if (!v || !v.description) throw new ConvertError('novideo', 'No readable video track in this file.');
    const target = Math.min(sec, v.duration * 0.5) * v.timescale;
    const order = v.samples.map((s, i) => i).sort((x, y) => v.samples[x].cts - v.samples[y].cts);
    let pi = order.findIndex((i) => v.samples[i].cts >= target); if (pi < 0) pi = order.length - 1;
    const want = new Set(order.slice(Math.max(0, pi - count + 1), pi + 1).map((i) => Math.round(v.samples[i].cts / v.timescale * 1e6)));
    const first = Math.min(...order.slice(Math.max(0, pi - count + 1), pi + 1));
    let k = first; while (k > 0 && !v.samples[k].key) k--;
    const last = Math.max(...order.slice(0, pi + 1).slice(-count));
    const cfg = { codec: codecString(v), description: v.description, codedWidth: v.width, codedHeight: v.height };
    const got = []; let err = null;
    const dec = new VideoDecoder({ output: (f) => { if (want.has(f.timestamp)) got.push(f); else f.close(); }, error: (e) => { err = e; } });
    dec.configure(cfg);
    for (let j = k; j <= Math.min(last + 4, v.samples.length - 1); j++) {
      const s = v.samples[j];
      dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.cts / v.timescale * 1e6), data: await read(file, s.off, s.size) }));
    }
    await dec.flush().catch((e) => { err = err || e; });
    dec.close();
    if (!got.length) throw err || new ConvertError('decode', 'This browser cannot read this video.');
    got.sort((x, y) => x.timestamp - y.timestamp);
    return { frames: got, rotation: v.rotation, width: v.width, height: v.height };
  }

  // one decoded frame near `sec` (for the before/after preview), with the track's rotation
  async function frameAt(file, sec = 1) {
    const { video: v } = await demux(file);
    if (!v || !v.description) throw new ConvertError('novideo', 'No readable video track in this file.');
    const target = Math.min(sec, v.duration * 0.5) * v.timescale;
    let i = v.samples.findIndex((s) => s.cts >= target); if (i < 0) i = v.samples.length - 1;
    let k = i; while (k > 0 && !v.samples[k].key) k--;
    const cfg = { codec: codecString(v), description: v.description, codedWidth: v.width, codedHeight: v.height };
    let last = null, err = null;
    const dec = new VideoDecoder({ output: (f) => { if (last) last.close(); last = f; }, error: (e) => { err = e; } });
    dec.configure(cfg);
    for (let j = k; j <= Math.min(i + 3, v.samples.length - 1); j++) {
      const s = v.samples[j];
      dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.cts / v.timescale * 1e6), data: await read(file, s.off, s.size) }));
    }
    await dec.flush().catch((e) => { err = err || e; });
    dec.close();
    if (!last) throw err || new ConvertError('decode', 'This browser cannot read this video.');
    return { frame: last, rotation: v.rotation };
  }

  window.RiseConvert = { needs, plan, prepare, supported, convert, frameAt, framesAt, smoothPlan, smooth, studio, tunePlan, upsFor, ConvertError };
})();
