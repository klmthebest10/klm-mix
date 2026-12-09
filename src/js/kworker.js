/* KLM - kode pekerja KLMCAM → mesin native (dipakai tampilan KLM & proses kamera terpisah N6). Lihat nengine.js. */
'use strict';
window.KLM_KR = `let port = null; const cams = new Map(); let OUT = [1920, 1080];
const hd = (f, h) => { const m = f.colorSpace && f.colorSpace.matrix; return m ? (m === 'bt709' ? 1 : 0) : (h >= 720 ? 1 : 0); };
const G = { gl: null, bad: false, prog: null, tex: null, fb: null, ft: null, fw: 0, fh: 0, u: {} };
function glInit() {
  const cv = new OffscreenCanvas(4, 4), gl = cv.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('webgl2');
  const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const vs = '#version 300 es\\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0.0,1.0);}';
  // satu gambar RGBA8 lebar W/4, tinggi H*1.5: baris 0..H-1 = bidang Y (4 piksel per texel), sisanya = bidang UV (2 pasang per texel)
  // → hasil readPixels persis tata letak NV12. BT.709 rentang terbatas. u_o = jarak 4 sadapan (rata-rata) saat diperkecil jauh.
  const fs = '#version 300 es\\nprecision highp float;uniform sampler2D s;uniform vec2 wh;uniform vec2 o;out vec4 c;'
    + 'vec3 px(vec2 u){return 0.25*(texture(s,u+vec2(-o.x,-o.y)).rgb+texture(s,u+vec2(o.x,-o.y)).rgb+texture(s,u+vec2(-o.x,o.y)).rgb+texture(s,u+vec2(o.x,o.y)).rgb);}'
    + 'float Y(vec3 p){return dot(p,vec3(0.2126,0.7152,0.0722));}'
    + 'void main(){float X=floor(gl_FragCoord.x),R=floor(gl_FragCoord.y);'
    + 'if(R<wh.y){float v=(R+0.5)/wh.y;vec4 y;for(int k=0;k<4;k++){y[k]=16.0/255.0+219.0/255.0*Y(px(vec2((X*4.0+float(k)+0.5)/wh.x,v)));}c=y;}'
    + 'else{float r=R-wh.y;float v=(2.0*r+1.0)/wh.y;vec4 q;for(int k=0;k<2;k++){vec3 p=px(vec2((2.0*(X*2.0+float(k))+1.0)/wh.x,v));float l=Y(p);'
    + 'q[k*2]=128.0/255.0+224.0/255.0*(p.b-l)/1.8556;q[k*2+1]=128.0/255.0+224.0/255.0*(p.r-l)/1.5748;}c=q;}}';
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  gl.useProgram(pr); G.u = { s: gl.getUniformLocation(pr, 's'), wh: gl.getUniformLocation(pr, 'wh'), o: gl.getUniformLocation(pr, 'o') };
  G.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, G.tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  G.ft = gl.createTexture(); G.fb = gl.createFramebuffer(); G.gl = gl; G.prog = pr;
}
/** frame → NV12 berukuran tw×th lewat GPU; null bila WebGL2 tidak bisa */
function glNV12(f, tw, th) {
  if (G.bad) return null;
  try {
    if (!G.gl) glInit();
    const gl = G.gl, fw = tw / 4, fh = th * 3 / 2;
    if (G.fw !== fw || G.fh !== fh) {
      gl.bindTexture(gl.TEXTURE_2D, G.ft); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, G.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, G.ft, 0);
      G.fw = fw; G.fh = fh;
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f);
    const sw = f.displayWidth, shh = f.displayHeight, k = sw / tw; // rasio perkecil
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fb); gl.viewport(0, 0, fw, fh);
    gl.uniform1i(G.u.s, 0); gl.uniform2f(G.u.wh, tw, th); gl.uniform2f(G.u.o, k > 1.5 ? 0.25 / tw : 0, k > 1.5 ? 0.25 / th : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const out = new Uint8Array(tw * th * 3 / 2); gl.readPixels(0, 0, fw, fh, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out.buffer;
  } catch (e) { G.bad = true; G.err = String(e && e.message || e); return null; }
}
async function pump(id, readable) {
  const c = cams.get(id); if (!c) return; const r = readable.getReader(); c.reader = r;
  let cv = null, cx = null;
  for (;;) {
    let x; try { x = await r.read(); } catch (e) { break; } if (x.done) break;
    const f = x.value, now = performance.now();
    if (c.lastAt && now - c.lastAt > 300) c.gaps.push(now); c.lastAt = now; c.n++;
    if (f.displayWidth !== c.lsw || f.displayHeight !== c.lsh) { if (c.lsw) c.rch.push(now); c.lsw = f.displayWidth; c.lsh = f.displayHeight; } // HP mengubah resolusi (WebRTC menyesuaikan jaringan)
    if (!c.on || !port || c.busy >= 2) { f.close(); if (c.on) c.drop++; continue; }
    if (c.gap && now - c.sentAt < c.gap) { f.close(); continue; } // jembatan universal: input yang tidak tampil cukup ±5 fps
    c.sentAt = now; // salinan sebelumnya belum selesai → lewati (frame mandiri, aman)
    c.busy++; const seq = ++c.seq;
    (async () => { try {
      const vr = f.visibleRect || { x: 0, y: 0, width: f.displayWidth, height: f.displayHeight };
      let W = vr.width & ~1, H = vr.height & ~1, rect = { x: vr.x, y: vr.y, width: W, height: H };
      let buf = null, fmt = 0, gpu = false; const fm = f.format || '';
      // lebih besar dari output (HP 2K/4K) atau tekstur GPU → diperkecil & dikonversi di GPU
      // perkecil di GPU hanya untuk frame yang memang lebih besar dari output (2K/4K). HP tegak (1080×1920) jumlah pikselnya sama
      // dengan output → tetap jalur salin langsung; dulu ikut jalur GPU sehingga tafsiran warnanya berganti saat HP diputar
      const sc = Math.min(1, OUT[0] / f.displayWidth, OUT[1] / f.displayHeight), big = f.displayWidth * f.displayHeight > OUT[0] * OUT[1] * 1.1;
      if ((big && sc < 0.999) || !(fm === 'NV12' || fm === 'I420' || fm === 'I420A')) {
        const tw = Math.max(4, Math.floor(f.displayWidth * sc / 4) * 4), th = Math.max(2, Math.floor(f.displayHeight * sc / 2) * 2);
        const b = glNV12(f, tw, th); if (b) { buf = b; W = tw; H = th; gpu = true; }
      }
      if (gpu) {}
      else if (fm === 'NV12') { buf = new ArrayBuffer(W * H * 3 / 2); await f.copyTo(buf, { rect, layout: [{ offset: 0, stride: W }, { offset: W * H, stride: W }] }); }
      else if (fm === 'I420' || fm === 'I420A') {
        const t = new Uint8Array(W * H * (fm === 'I420A' ? 5 : 3) / 2), q = W * H / 4;
        const lay = [{ offset: 0, stride: W }, { offset: W * H, stride: W / 2 }, { offset: W * H + q, stride: W / 2 }]; if (fm === 'I420A') lay.push({ offset: W * H * 3 / 2, stride: W });
        await f.copyTo(t, { rect, layout: lay });
        const o = new Uint8Array(W * H * 3 / 2); o.set(t.subarray(0, W * H)); const u = W * H, v = u + q;
        for (let i = 0, j = W * H; i < q; i++, j += 2) { o[j] = t[u + i]; o[j + 1] = t[v + i]; } buf = o.buffer;
      } else { // format lain / tekstur GPU tanpa akses CPU → lewat kanvas (BGRA)
        if (!cv || cv.width !== W || cv.height !== H) { cv = new OffscreenCanvas(W, H); cx = cv.getContext('2d', { willReadFrequently: true }); }
        cx.drawImage(f, vr.x, vr.y, W, H, 0, 0, W, H); const d = cx.getImageData(0, 0, W, H).data;
        for (let i = 0; i < d.length; i += 4) { const t2 = d[i]; d[i] = d[i + 2]; d[i + 2] = t2; } buf = d.buffer; fmt = 2;
      }
      // tafsiran warna DIKUNCI per kamera. Dulu diikuti per frame: saat HP digerakkan WebRTC mengganti resolusi / dekoder, info
      // warnanya ikut berganti (rentang penuh ↔ terbatas, BT.601 ↔ BT.709) → gambar berkedip lebih kontras/pucat sesaat.
      // Rentang penuh juga dideteksi dari isi gambar (ada luma < 7 / > 251, mustahil di rentang terbatas); sekali penuh tetap penuh.
      let mh = 1, mf = 0;
      if (!gpu) {
        const cs = f.colorSpace || {};
        if (c.mx == null) c.mx = cs.matrix ? (cs.matrix === 'bt709' ? 1 : 0) : (H >= 720 ? 1 : 0);
        if (cs.fullRange === true) c.fullSeen = true;
        if (!c.fullSeen && fmt === 0 && buf && (c.n & 7) === 0) { // tiap 8 frame: ±8 ribu titik luma
          const y = new Uint8Array(buf, 0, W * H), st = Math.max(1, Math.floor(W * H / 8000)); let o = 0, n = 0;
          for (let i = (st >> 1); i < y.length; i += st) { const v = y[i]; if (v < 7 || v > 251) o++; n++; }
          if (n && o / n > 0.01) { if (++c.fullEv >= 3) c.fullSeen = true; } else if (c.fullEv > 0 && o === 0) c.fullEv--;
        }
        mh = c.mx; mf = c.fullSeen ? 1 : 0;
      }
      if (seq < c.posted) { c.ooo++; return; } // frame lebih lama selesai belakangan → dibuang (tidak pernah tayang mundur)
      c.posted = seq;
      const ck = (gpu ? 'g' : 'c') + mh + mf; if (ck !== c.ck) { if (c.ck) c.cch.push(performance.now()); c.ck = ck; }
      const m = { id: c.eid, raw: 1, fmt, w: W, h: H, hd: mh, full: mf, ts: Math.max(0, Math.round(f.timestamp || 0)), buf };
      try { port.postMessage(m); c.sent++; c.fmt = (fm || 'gpu') + (gpu ? '→gl' : ''); c.w = W; c.h = H; c.sw = f.displayWidth; c.sh = f.displayHeight; } catch (e) { port = null; }
    } catch (e) { c.err = String(e && e.message || e); } finally { f.close(); c.busy--; } })();
  }
  c.reader = null;
}
setInterval(() => { const now = performance.now(); postMessage({ st: [...cams].map(([id, c]) => { c.gaps = c.gaps.filter((t) => now - t < 60000); c.rch = c.rch.filter((t) => now - t < 60000); c.cch = c.cch.filter((t) => now - t < 60000); return [id, { n: c.n, sent: c.sent, drop: c.drop, gaps: c.gaps.length, fmt: c.fmt, w: c.w, h: c.h, sw: c.sw, sh: c.sh, rch: c.rch.length, cch: c.cch.length, cs: c.ck || '', ooo: c.ooo, err: c.err || G.err || '', live: now - (c.lastAt || 0) < 1500 }]; }) }); }, 1000);
onmessage = (e) => { const m = e.data || {};
  if (m.port) port = m.port;
  if (m.out && m.out[0] > 0 && m.out[1] > 0) OUT = [m.out[0], m.out[1]];
  if (m.add) { const old = cams.get(m.add); if (old && old.reader) try { old.reader.cancel(); } catch (er) {} if (old && old.track) try { old.track.stop(); } catch (er) {}
    const c = { eid: m.add, on: !!m.on, busy: 0, n: 0, sent: 0, drop: 0, gaps: [], rch: [], cch: [], lsw: 0, lsh: 0, ck: '', mx: null, fullSeen: false, fullEv: 0, seq: 0, posted: 0, ooo: 0, lastAt: 0, fmt: '', w: 0, h: 0, err: '', track: m.track || null, gap: 0, sentAt: 0 }; cams.set(m.add, c);
    let rd = m.readable; if (!rd && m.track) { try { rd = new MediaStreamTrackProcessor({ track: m.track, maxBufferSize: 2 }).readable; } catch (er) { c.err = 'MediaStreamTrackProcessor: ' + er.message; } }
    if (rd) pump(m.add, rd); }
  if (m.on) { const c = cams.get(m.on); if (c) c.on = true; }
  if (m.gap) { const c = cams.get(m.gap[0]); if (c) c.gap = m.gap[1]; }
  if (m.off) { const c = cams.get(m.off); if (c) c.on = false; }
  if (m.del) { const c = cams.get(m.del); if (c) { c.on = false; if (c.reader) try { c.reader.cancel(); } catch (er) {} if (c.track) try { c.track.stop(); } catch (er) {} } cams.delete(m.del); } };`;
