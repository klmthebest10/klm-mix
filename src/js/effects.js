/* KLM - efek GPU (WebGL): koreksi warna + LUT 3D + ketajaman + eksposur/white balance + chroma key */
'use strict';
(function (KM) {
  const VS = `attribute vec2 p; varying vec2 uv; void main(){ uv = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;
  // urutan sama dengan psFx di mesin native: kunci (chroma/luma) → ketajaman → eksposur & WB (linear) → koreksi dasar → LUT
  const FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  varying vec2 uv; uniform sampler2D tex; uniform sampler2D lutTex;
  uniform float bri, con, sat, hue, gam;
  uniform float keyOn, sim, smo, spill; uniform vec3 keyCol;
  uniform float lumaOn, lumaLo, lumaHi;
  uniform vec2 px; uniform float sharp, expo, lutN, lutAmt; uniform vec3 wb;
  const vec3 LW = vec3(0.2126,0.7152,0.0722);
  vec2 chroma(vec3 c){ return vec2(-0.1687*c.r-0.3313*c.g+0.5*c.b, 0.5*c.r-0.4187*c.g-0.0813*c.b); }
  vec3 hueRot(vec3 c, float a){
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c*ca + cross(k,c)*sin(a) + k*dot(k,c)*(1.0-ca);
  }
  // LUT 3D dikemas 2D: irisan biru berjejer (lebar N*N, tinggi N); r & g bilinear oleh GPU, b diinterpolasi manual
  vec3 lut3(vec3 c){
    c = clamp(c, 0.0, 1.0);
    float n = lutN, b = c.b * (n - 1.0), b0 = floor(b), b1 = min(b0 + 1.0, n - 1.0);
    float x = (c.r * (n - 1.0) + 0.5) / (n * n), y = (c.g * (n - 1.0) + 0.5) / n;
    vec3 s0 = texture2D(lutTex, vec2(x + b0 / n, y)).rgb, s1 = texture2D(lutTex, vec2(x + b1 / n, y)).rgb;
    return mix(s0, s1, b - b0);
  }
  void main(){
    vec4 s = texture2D(tex, uv);
    vec3 c = s.rgb; float a = s.a; vec3 c0 = c;
    if (keyOn > 0.5) {
      float d = distance(chroma(c), chroma(keyCol));
      float k = smoothstep(sim, sim + smo, d);
      a *= k;
      float lum = dot(c, LW);
      c = mix(vec3(lum), c, pow(clamp(d / max(spill,0.0001), 0.0, 1.0), 1.5));
    }
    if (lumaOn > 0.5) {
      float l = dot(c, LW);
      a *= smoothstep(lumaLo, lumaHi, l);
    }
    if (sharp > 0.0) { // unsharp mask pada luminansi (tanpa pinggiran warna), dibatasi agar tidak ada halo
      vec3 bl = (texture2D(tex, uv + vec2(px.x, 0.0)).rgb + texture2D(tex, uv - vec2(px.x, 0.0)).rgb + texture2D(tex, uv + vec2(0.0, px.y)).rgb + texture2D(tex, uv - vec2(0.0, px.y)).rgb) * 0.25;
      c += vec3(sharp * clamp(dot(c0 - bl, LW), -0.2, 0.2));
    }
    if (expo != 1.0 || wb != vec3(1.0)) c = pow(pow(max(c, 0.0), vec3(2.2)) * expo * wb, vec3(1.0 / 2.2));
    c = c + bri;
    c = (c - 0.5) * con + 0.5;
    float l2 = dot(c, LW);
    c = mix(vec3(l2), c, sat);
    if (hue != 0.0) c = hueRot(c, hue);
    c = pow(clamp(c,0.0,1.0), vec3(1.0/gam));
    if (lutN > 1.5) c = mix(c, lut3(c), lutAmt);
    gl_FragColor = vec4(c * a, a);
  }`;

  let gl = null, glCanvas = null, prog = null, tex = null, U = {};
  const lutTex = new Map(); // kunci LUT → { t, ver, n, at }
  function init() {
    if (gl) return true;
    glCanvas = document.createElement('canvas');
    glCanvas.width = KM.settings.width; glCanvas.height = KM.settings.height;
    gl = glCanvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) { console.warn('WebGL tidak tersedia, efek dinonaktifkan'); return false; }
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s)); return s; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog); gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    ['tex', 'bri', 'con', 'sat', 'hue', 'gam', 'keyOn', 'sim', 'smo', 'spill', 'keyCol', 'lumaOn', 'lumaLo', 'lumaHi', 'lutTex', 'px', 'sharp', 'expo', 'lutN', 'lutAmt', 'wb'].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
    return true;
  }
  /** tekstur LUT (unit 1) untuk kunci ini; dibuat sekali, diperbarui bila isinya berubah (impor ulang) */
  function bindLut(key) {
    const L = KM.lut && KM.lut.get(key); if (!L) return 0;
    let e = lutTex.get(key);
    if (!e || e.ver !== L.ver || e.L !== L) {
      if (!e) { e = { t: gl.createTexture() }; lutTex.set(key, e); }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, e.t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, L.n * L.n, L.n, 0, gl.RGBA, gl.UNSIGNED_BYTE, KM.lut.pack2D(L));
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      e.ver = L.ver; e.L = L; e.n = L.n;
      if (lutTex.size > 16) { // batasi memori GPU: buang yang paling lama tidak dipakai
        let old = null; for (const [k, v] of lutTex) if (k !== key && (!old || v.at < old[1].at)) old = [k, v];
        if (old) { gl.deleteTexture(old[1].t); lutTex.delete(old[0]); }
      }
    } else { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, e.t); }
    e.at = performance.now();
    gl.activeTexture(gl.TEXTURE0);
    return e.n;
  }

  function hex2rgb(hex) {
    const n = parseInt((hex || '#00ff00').replace('#', ''), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  KM.fx = {
    needs(inp) {
      const c = inp.cc, k = inp.key;
      return !!((k && (k.on || k.lumaOn)) || (c && c.on && (c.bri !== 0 || c.con !== 1 || c.sat !== 1 || c.hue !== 0 || c.gam !== 1 || (KM.lut && KM.lut.advanced(inp)))));
    },
    /** parameter lanjutan yang berlaku (koreksi warna aktif) — dipakai juga oleh mesin native */
    adv(inp) {
      const c = inp.cc || {}, on = !!c.on && KM.lut;
      const key = on ? KM.lut.keyOf(inp) : '';
      return { key, amt: key ? Math.max(0, Math.min(1, c.lutAmt == null ? 1 : c.lutAmt)) : 0, sharp: on ? Math.max(0, Math.min(1, c.sharp || 0)) * 1.5 : 0,
        ev: on ? Math.max(-3, Math.min(3, c.exp || 0)) : 0, wb: on ? KM.lut.wbGains(c.temp, c.tint) : [1, 1, 1] };
    },
    /** proses sumber → kanvas 2D milik input. */
    process(inp, src, sw, sh) {
      if (!init() || !sw || !sh) return null;
      const W = glCanvas.width, H = glCanvas.height;
      let s = Math.min(1, W / sw, H / sh);
      const ow = Math.max(2, Math.round(sw * s)), oh = Math.max(2, Math.round(sh * s));
      const rt = inp.rt;
      if (!rt.fxCanvas) { rt.fxCanvas = document.createElement('canvas'); rt.fxCtx = rt.fxCanvas.getContext('2d'); }
      if (rt.fxCanvas.width !== ow || rt.fxCanvas.height !== oh) { rt.fxCanvas.width = ow; rt.fxCanvas.height = oh; }
      try { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); }
      catch (e) { return null; }
      const c = inp.cc || {}, k = inp.key || {};
      const ccOn = !!c.on, A = KM.fx.adv(inp);
      const n = A.key ? bindLut(A.key) : 0;
      gl.viewport(0, 0, ow, oh);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1i(U.tex, 0); gl.uniform1i(U.lutTex, 1);
      gl.uniform1f(U.bri, ccOn ? (c.bri || 0) : 0);
      gl.uniform1f(U.con, ccOn ? (c.con == null ? 1 : c.con) : 1);
      gl.uniform1f(U.sat, ccOn ? (c.sat == null ? 1 : c.sat) : 1);
      gl.uniform1f(U.hue, ccOn ? ((c.hue || 0) * Math.PI / 180) : 0);
      gl.uniform1f(U.gam, ccOn ? (c.gam || 1) : 1);
      gl.uniform1f(U.keyOn, k.on ? 1 : 0);
      gl.uniform3fv(U.keyCol, hex2rgb(k.color));
      gl.uniform1f(U.sim, k.sim == null ? 0.4 : k.sim);
      gl.uniform1f(U.smo, k.smooth == null ? 0.08 : k.smooth);
      gl.uniform1f(U.spill, k.spill == null ? 0.1 : k.spill);
      gl.uniform1f(U.lumaOn, k.lumaOn ? 1 : 0);
      gl.uniform1f(U.lumaLo, k.lumaLo == null ? 0.05 : k.lumaLo);
      gl.uniform1f(U.lumaHi, k.lumaHi == null ? 0.15 : k.lumaHi);
      gl.uniform2f(U.px, 1 / ow, 1 / oh);
      gl.uniform1f(U.sharp, A.sharp);
      gl.uniform1f(U.expo, Math.pow(2, A.ev));
      gl.uniform3fv(U.wb, A.wb);
      gl.uniform1f(U.lutN, n || 0);
      gl.uniform1f(U.lutAmt, A.amt);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      rt.fxCtx.clearRect(0, 0, ow, oh);
      rt.fxCtx.drawImage(glCanvas, 0, H - oh, ow, oh, 0, 0, ow, oh);
      return rt.fxCanvas;
    },
    resize() { if (glCanvas) { glCanvas.width = KM.settings.width; glCanvas.height = KM.settings.height; } }
  };
})(window.KM);
