/* Prism Studio — makes the picture itself better, frame by frame, on the device's graphics chip (WebGL 2).
   Three passes per frame, in presentation order:
     1. denoise — an edge-preserving (bilateral) filter in space, plus a motion-aware filter in time: where a pixel
                  hasn't moved, it is averaged with the previous clean frame (grain goes), where it moved it is left
                  alone (no smearing)
     2. motion blur — blends the frame with the one before it only where things move, like a film camera's shutter
     3. detail + colour — contrast-adaptive sharpening of fine detail, then the colour look
   Inside the chip every pass works in 16-bit float where the device allows, so gradients never band.
   The same renderer draws the before/after preview and the frames that get encoded.

   RiseStudio.supported()            → WebGL 2 available
   RiseStudio.settings(ui)           → shader numbers from the panel's 0–100 values and look
   RiseStudio.create(width, height)  → { canvas, draw(source, st), reset() } — reset between videos */
(function () {
  'use strict';

  // looks: contrast, saturation, vibrance (lifts dull colours more than strong ones), warmth, shadow lift,
  // and split toning (shadows → teal, highlights → orange) for the cinematic look
  const LOOKS = {
    natural: { contrast: 1.06, saturation: 1.06, vibrance: 0.2, warmth: 0.0, lift: 0.012, split: 0 },
    vivid: { contrast: 1.08, saturation: 1.12, vibrance: 0.3, warmth: 0.008, lift: 0.01, split: 0 },
    cinema: { contrast: 1.1, saturation: 0.96, vibrance: 0.14, warmth: 0.015, lift: 0.02, split: 0.06 },
    warm: { contrast: 1.06, saturation: 1.08, vibrance: 0.2, warmth: 0.045, lift: 0.012, split: 0 }
  };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  // ui: { look, color, detail, denoise, blur } with 0–100 sliders. Every slider tops out where the picture still
  // looks clean, so 100 is strong, never broken: sharpening stops before it rings or lifts grain, the time part of
  // the denoise before it smears slow movement, motion blur before it doubles the image. fps: the video's frame
  // rate — at 30 fps the frames are far apart, so the blur is kept lighter
  function settings(ui = {}, fps = 60) {
    const p = LOOKS[ui.look] || LOOKS.natural, t = clamp01((ui.color ?? 50) / 100), dn = clamp01((ui.denoise ?? 0) / 100);
    return {
      contrast: lerp(1, p.contrast, t), saturation: lerp(1, p.saturation, t), vibrance: p.vibrance * t,
      warmth: p.warmth * t, lift: p.lift * t, split: p.split * t,
      sharpen: clamp01((ui.detail ?? 0) / 100) * 0.5,
      soft: dn * 0.35,                        // spatial part of the denoise
      temporal: dn * 0.45,                    // time part: how much a still pixel leans on the previous clean frame
      blur: clamp01((ui.blur ?? 0) / 100) * (fps > 45 ? 0.32 : 0.2)   // most of the previous frame blended in
    };
  }
  // true when the settings leave the picture exactly as it is
  const neutral = (ui) => !((ui.color ?? 0) || (ui.detail ?? 0) || (ui.denoise ?? 0) || (ui.blur ?? 0) || (ui.size ?? 0));

  const VS = `#version 300 es
  in vec2 p; out vec2 uv; uniform float flipY;
  void main() { uv = p * vec2(0.5, 0.5 * flipY) + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

  // pass 1: denoise in space (bilateral) and in time (against the previous clean frame, only where nothing moved)
  const FS_DENOISE = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 o; uniform sampler2D src, prev; uniform vec2 px; uniform float soft, temporal, hasPrev;
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  void main() {
    vec3 c = texture(src, uv).rgb, s = c;
    if (soft > 0.001) {
      float sr = mix(0.025, 0.09, soft);
      vec3 sum = c; float w = 1.0;
      for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        if (x == 0 && y == 0) continue;
        vec2 d = vec2(float(x), float(y));
        vec3 n = texture(src, uv + d * px).rgb, diff = n - c;
        float k = exp(-dot(d, d) / 4.5) * exp(-dot(diff, diff) / (2.0 * sr * sr));
        sum += n * k; w += k;
      }
      s = mix(c, sum / w, soft);
    }
    if (temporal > 0.001 && hasPrev > 0.5) {
      // motion is judged on a 3×3 average so grain itself doesn't count as movement
      float dc = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 q = uv + vec2(float(x), float(y)) * px;
        dc += luma(texture(src, q).rgb) - luma(texture(prev, q).rgb);
      }
      float still = 1.0 - smoothstep(0.004, 0.018, abs(dc / 9.0));
      s = mix(s, texture(prev, uv).rgb, still * temporal);
    }
    o = vec4(s, 1.0);
  }`;

  // pass 2: motion blur — the previous frame is blended in only where the picture moved
  const FS_BLUR = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 o; uniform sampler2D src, prev; uniform float blur, hasPrev;
  void main() {
    vec3 c = texture(src, uv).rgb;
    if (blur < 0.001 || hasPrev < 0.5) { o = vec4(c, 1.0); return; }
    vec3 p = texture(prev, uv).rgb;
    float moved = smoothstep(0.03, 0.1, length(c - p));
    o = vec4(mix(c, p, blur * moved), 1.0);
  }`;

  // pass 3: contrast-adaptive sharpening + colour, flipped upright onto the canvas
  const FS_GRADE = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 px;
  uniform float sharpen, contrast, saturation, vibrance, warmth, lift, split;
  void main() {
    vec3 c = texture(src, uv).rgb;
    if (sharpen > 0.001) {
      vec3 n = texture(src, uv + vec2(0.0, -px.y)).rgb, s = texture(src, uv + vec2(0.0, px.y)).rgb;
      vec3 e = texture(src, uv + vec2(px.x, 0.0)).rgb, w = texture(src, uv + vec2(-px.x, 0.0)).rgb;
      // sharpen less where contrast is already high, so edges never ring or look fake
      vec3 mn = min(c, min(min(n, s), min(e, w))), mx = max(c, max(max(n, s), max(e, w)));
      vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
      vec3 wgt = -amp * mix(0.125, 0.2, sharpen) * sharpen;
      c = clamp((c + (n + s + e + w) * wgt) / (1.0 + 4.0 * wgt), 0.0, 1.0);
    }
    c = c * (1.0 - lift) + lift;
    c = (c - 0.5) * contrast + 0.5;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    c = mix(vec3(l), c, saturation * (1.0 + vibrance * (1.0 - sat)));
    c += vec3(warmth, warmth * 0.25, -warmth);
    c += split * (vec3(-0.6, 0.1, 0.5) * (1.0 - smoothstep(0.0, 0.5, l)) + vec3(0.6, 0.15, -0.5) * smoothstep(0.5, 1.0, l)) * 0.5;
    o = vec4(clamp(c, 0.0, 1.0), 1.0);
  }`;

  function supported() {
    try { const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(2, 2) : document.createElement('canvas'); return !!c.getContext('webgl2'); }
    catch { return false; }
  }

  function create(width, height, opts = {}) {
    const canvas = opts.canvas || (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height }));
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error('This device has no WebGL 2.');
    // 16-bit float between passes where the device can render to it, so gradients never band
    const half = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    const prog = (fs) => {
      const p = gl.createProgram();
      [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]].forEach(([t, src]) => {
        const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      });
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    };
    const P = { den: prog(FS_DENOISE), blur: prog(FS_BLUR), grade: prog(FS_GRADE) };
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const tex = (filter) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, filter)); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((k) => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)); return t; };
    // a render target: texture + framebuffer at the output size
    const target = () => {
      const t = tex(gl.NEAREST);
      if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, fb };
    };
    // the source is sampled with linear filtering: at the same size that is exact, and an upscale comes out smooth
    // (the detail pass then restores the edges)
    const srcTex = tex(gl.LINEAR);
    // denoised frames ping-pong (this frame / the previous clean frame), blurred frame, previous denoised for blur
    const den = [target(), target()], mid = target();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let cur = 0, frames = 0;
    const set = (p, name, ...v) => { const loc = gl.getUniformLocation(p, name); if (loc) (v.length === 1 ? gl.uniform1f : gl.uniform2f).call(gl, loc, ...v); };
    const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };
    const sampler = (p, name, unit) => gl.uniform1i(gl.getUniformLocation(p, name), unit);

    // source: VideoFrame, video element, image bitmap or canvas, as stored (no rotation — the rotation stays a flag
    // in the file); it may be smaller than the output, then it is scaled up on the way in
    function draw(source, st) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      bind(0, srcTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      const a = den[cur], b = den[cur ^ 1], hasPrev = frames > 0 ? 1 : 0;
      gl.viewport(0, 0, width, height);
      // 1. denoise → a (previous clean frame is b)
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb); gl.useProgram(P.den);
      bind(0, srcTex); bind(1, b.t); sampler(P.den, 'src', 0); sampler(P.den, 'prev', 1);
      set(P.den, 'flipY', 1); set(P.den, 'px', 1 / width, 1 / height);
      set(P.den, 'soft', st.soft); set(P.den, 'temporal', st.temporal); set(P.den, 'hasPrev', hasPrev);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      // 2. motion blur → mid (against the previous clean frame)
      gl.bindFramebuffer(gl.FRAMEBUFFER, mid.fb); gl.useProgram(P.blur);
      bind(0, a.t); bind(1, b.t); sampler(P.blur, 'src', 0); sampler(P.blur, 'prev', 1);
      set(P.blur, 'flipY', 1); set(P.blur, 'blur', st.blur); set(P.blur, 'hasPrev', hasPrev);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      // 3. detail + colour → the canvas, flipped upright
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(P.grade);
      bind(0, mid.t); sampler(P.grade, 'src', 0);
      set(P.grade, 'flipY', -1); set(P.grade, 'px', 1 / width, 1 / height);
      ['sharpen', 'contrast', 'saturation', 'vibrance', 'warmth', 'lift', 'split'].forEach((k) => set(P.grade, k, st[k]));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.activeTexture(gl.TEXTURE0);
      cur ^= 1; frames++;
      return canvas;
    }
    function reset() { cur = 0; frames = 0; }
    return { canvas, draw, reset, gl, half };
  }

  window.RiseStudio = { supported, settings, neutral, create, LOOKS: Object.keys(LOOKS) };
})();
