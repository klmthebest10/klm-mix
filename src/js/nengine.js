/* KLM — pengendali mesin video native (klm-engine, Direct3D 11) — Fase 1–2, EKSPERIMEN.
 *
 * Bila aktif (Pengaturan → Performa → Mesin video native), monitor Preview / Program digambar oleh mesin native di GPU
 * pada jendela yang ditempel tepat di atas kanvas monitor. Mesin JS tetap menjadi acuan keadaan (input, transisi) dan
 * tetap merender Program untuk semua output (rekam, streaming, NDI, replay, multiview) — mesin native hanya mengambil
 * alih TAMPILAN monitor, sehingga kanvas monitor JS boleh berhenti dicat selama itu.
 *
 * Fase 1 mendukung sumber: Warna/Gradien, Color Bars, Tangkap Layar (DXGI Desktop Duplication, zero-copy GPU).
 * Fase 2: grafis UTC ON AIR (Acara & Scoreboard) di atas Program — tekstur GPU lapisan offscreen yang sama dikirim ke
 * mesin native (handle NT, tanpa salinan CPU), running text native digulir mesin native.
 * Fase 3: kamera USB / capture card dibuka mesin native lewat Media Foundation (dekode & konversi warna di GPU). Frame
 * kamera tampil langsung di monitor native dan dikirim ke mesin JS sebagai tekstur GPU bersama (VideoFrame) untuk
 * Program/rekam/streaming — perangkat hanya dibuka sekali, tanpa salinan CPU.
 * Fase 4a: KLMCAM — frame yang sudah didekode WebRTC Chromium (penyangga jitter, kirim ulang, irama tayang) disalin
 * pekerja (NV12) langsung ke mesin native → tampil di monitor native. Jalur JS tetap berjalan seperti biasa (rekam dll).
 * Fase 5: file video (dekode DXVA, posisi mengikuti elemen video KLM — audio tetap dari KLM) & gambar (WIC).
 * Fase 8: posisi & rotasi input/kotak, koreksi warna, chroma/luma key, latar AI (mask dari model segmentasi KLM,
 * komposit di GPU native), semua transisi kecuali stinger, overlay zoom, FTB.
 * Fase 9: transisi stinger (video transparan diputar di halaman offscreen → tekstur GPU), grid Preview (komposisi
 * kotak + label + tally di ukuran panel Preview), latar AI dengan model segmentasi di mesin native.
 * Bila monitor menampilkan hal lain (sumber yang belum didukung) atau ada menu/dialog di
 * atas monitor, monitor itu otomatis kembali ke tampilan JS — tanpa kedip.
 */
'use strict';
(function (KM) {
  const N = KM.nengine = { segNative: false, segInfo: '', pvw: false, pgm: false, state: 'off', adapter: '', fps: 0, mem: 0, ms: 0, why: { pvw: '', pgm: '' }, available: false };
  const el = () => !!(window.klm && window.klm.isElectron && window.klm.send);
  // KLM Native = inti siaran → SELALU aktif (tidak ada lagi pilihan mematikannya). Semua bagiannya dipaksa menyala, juga untuk
  // pengguna lama yang pernah mematikannya dan preset lama yang membawa nilai mati. PC tanpa mesin native (file mesin tidak ada /
  // mesin tidak bisa berjalan) otomatis memakai jalur cadangan.
  const NATIVE_KEYS = ['nativeEngine', 'nativeCam', 'nativeKlmcam', 'nativeOut', 'nativeAudio', 'nativeMix', 'nativeMic', 'nativeMon', 'nativeBridge', 'nativeNetOut', 'nativeCards', 'nativeNdi'];
  function forceNative() { let ch = false; for (const k of NATIVE_KEYS) if (KM.settings[k] !== true) { KM.settings[k] = true; ch = true; } KM.settings.nativeAuto = false; KM.settings.nativeV2 = 3; return ch; }
  if (forceNative()) { try { KM.saveSettings(); } catch (e) {} }
  KM.on('settings', () => { if (forceNative()) { try { KM.saveSettings(); } catch (e) {} } });

  let running = false, ready = false, frameN = 0;
  const srcSent = new Map();   // id native → spesifikasi terakhir
  const srcErr = new Set();    // id native yang gagal di mesin (mis. layar di GPU lain) → selalu tampilan JS
  const scr = new Map();       // sourceId layar → {x,y,w,h} | null (sedang/ gagal dicari)
  const bus = {
    pvw: { want: false, shown: false, hideAt: -1, rect: '', id: null },
    pgm: { want: false, shown: false, hideAt: -1, rect: '', id: null }
  };
  let out = '', transKey = '', tbarSent = '', ftbSent = '', bsizeSent = '', stPlaying = -1;
  const sting = [{ src: '', ok: false, wait: false }, { src: '', ok: false, wait: false }]; // halaman video stinger offscreen per slot
  const attrSent = new Map(); // id mesin → { pos, fx, seg, segN } terakhir yang dikirim (Fase 8)
  // Fase 2: grafis UTC
  let utcWant = false, ulaySent = null, utcErr = '';
  const uready = new Set();
  const wready = new Set(); // sumber tekstur offscreen (Web Browser) yang sudah sampai di mesin native
  const cmd = (l) => { if (running) window.klm.send('nengine:cmd', l); };
  const nid = (inp) => 'i' + String(inp.id).replace(/[^\w.-]/g, '_').slice(0, 60);

  // ---------- sumber yang bisa dirender native ----------
  const hex = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim()); if (!m) return null; const v = parseInt(m[1], 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
  const plainPos = (p) => !p || (!p.x && !p.y && (p.zoom == null || p.zoom === 1) && !p.cropL && !p.cropR && !p.cropT && !p.cropB && !p.rot && (p.fit || 'fit') === 'fit');
  function resolveScreen(id) {
    if (scr.has(id)) return; scr.set(id, null);
    window.klm.invoke('nengine:screen-rect', id).then((r) => { scr.set(id, r || false); }).catch(() => scr.set(id, false));
  }
  // ---- Fase 8: posisi input, efek, latar AI — dikirim per sumber yang dipakai
  const SEG_MODE = { remove: 0, blur: 1, colour: 2, image: 3 };
  const segBgId = (inp) => hashId('sg', inp.id + '|' + ((inp.seg || {}).bgUrl || ''));
  // latar AI: model segmentasi KLM tetap berjalan (hanya mask, tanpa komposit kanvas) — komposit di GPU native
  function segTick(inp) {
    const rt = inp.rt; if (rt.segTickF === KM.engine.frame) return rt.segCrop;
    rt.segTickF = KM.engine.frame; rt.segCrop = null;
    const s = KM.inputs.source(inp); if (!s || !s.w || !s.h || s.src === rt.ph) return null;
    try { rt.segCrop = KM.seg.process(inp, s, true) || null; } catch (e) { rt.segCrop = null; }
    return rt.segCrop;
  }
  function segReady(inp) {
    if (N.segNative) { // model berjalan di mesin native: tidak perlu menunggu MediaPipe di KLM
      if (inp.seg.mode === 'image' && inp.seg.bgUrl) { const m = media.get(segBgId(inp)); return !!(m && m.ok); }
      return true;
    }
    const c = segTick(inp); if (!c || !inp.rt.segA) return false;
    if (inp.seg.mode === 'image' && inp.seg.bgUrl) { const m = media.get(segBgId(inp)); return !!(m && m.ok); }
    return true;
  }
  function segEntries(inp) { // gambar latar AI → mesin native
    const o = inp.seg; if (!o || o.mode !== 'image' || !o.bgUrl || !(KM.seg && KM.seg.on(inp))) return [];
    const rt = inp.rt;
    if (!rt.bgImg || rt.bgSrc !== o.bgUrl) { rt.bgSrc = o.bgUrl; const im = new Image(); im.crossOrigin = 'anonymous'; im.src = o.bgUrl; rt.bgImg = im; }
    const e = imageEntry(o.bgUrl, rt.bgImg); return e ? [Object.assign(e, { id: segBgId(inp) })] : [];
  }
  function attrSync(inp) {
    const k = rawEid(inp); if (!k) return;
    let a = attrSent.get(k); if (!a) { a = { pos: '', fx: '', seg: '', segN: -1 }; attrSent.set(k, a); }
    const p = inp.pos || {};
    const pos = plainPos(p) ? '-' : [p.fit === 'fill' ? 0 : p.fit === 'stretch' ? 2 : 1, num(p.zoom == null ? 1 : p.zoom), num(p.x || 0), num(p.y || 0), num(p.cropL || 0), num(p.cropR || 0), num(p.cropT || 0), num(p.cropB || 0), num(p.rot || 0, 2)].join(' ');
    if (pos !== a.pos) { a.pos = pos; cmd('ipos ' + k + ' ' + pos); }
    const dz = inp.type === 'klmcam' && inp.rt.dzoom > 1.001 ? num(inp.rt.dzoom, 3) : '1'; // zoom digital dari HP
    if (dz !== a.dz) { a.dz = dz; cmd('szoom ' + k + ' ' + dz); }
    let fx = '-';
    if (KM.fx && KM.fx.needs(inp)) {
      const c = inp.cc || {}, y = inp.key || {}, on = !!c.on, d = (v, def) => (v == null ? def : v);
      fx = [on ? 1 : 0, num(on ? d(c.bri, 0) : 0), num(on ? d(c.con, 1) : 1), num(on ? d(c.sat, 1) : 1), num(on ? (c.hue || 0) * Math.PI / 180 : 0), num(on ? c.gam || 1 : 1),
        y.on ? 1 : 0, hex6(y.color || '#00ff00') === '-' ? '00ff00' : hex6(y.color || '#00ff00'), num(d(y.sim, 0.4)), num(d(y.smooth, 0.08)), num(d(y.spill, 0.1)), y.lumaOn ? 1 : 0, num(d(y.lumaLo, 0.05)), num(d(y.lumaHi, 0.15))].join(' ');
      // LUT 3D, eksposur, white balance, ketajaman (effects.js & psFx memakai rumus yang sama)
      const A = KM.fx.adv(inp), L = A.key ? KM.lut.get(A.key) : null;
      fx += ' ' + [num(A.ev, 3), num(A.wb[0], 4), num(A.wb[1], 4), num(A.wb[2], 4), num(A.sharp, 3), num(L ? A.amt : 0, 3)].join(' ');
      const lk = L ? A.key + '#' + L.ver : '';
      if (lk !== (a.lut || '')) { a.lut = lk; window.klm.send('nengine:lut', k, L ? L.n : 0, L ? KM.lut.pack16(L).buffer : null); }
    } else if (a.lut) { a.lut = ''; window.klm.send('nengine:lut', k, 0, null); }
    if (fx !== a.fx) { a.fx = fx; cmd('fx ' + k + ' ' + fx); }
    let sg = '-';
    if (KM.seg && KM.seg.on(inp) && (N.segNative || inp.rt.segA)) {
      const o = inp.seg, c = (!N.segNative && inp.rt.segCrop) || { cx: 0, cy: 0, cw: 1 }, col = hex6(o.colour || '#00b140');
      const bg = o.mode === 'image' && o.bgUrl && media.get(segBgId(inp)) && media.get(segBgId(inp)).ok ? segBgId(inp) : '-';
      sg = [SEG_MODE[o.mode] == null ? 0 : SEG_MODE[o.mode], num(o.feather || 0, 2), num(o.blur || 0, 2), col === '-' ? '00b140' : col, bg, o.bgFit === 'fit' ? 1 : 0, num(c.cx), num(c.cy), num(c.cw),
        !N.segNative && o.hideEmpty && !inp.rt.person ? 1 : 0].join(' ');
      // model native: mesin menghitung mask, bingkai otomatis & deteksi orang sendiri (parameter sama dengan segment.js)
      if (N.segNative) sg += ' ' + [1, num(o.edge == null ? 0.5 : o.edge, 3), o.invert ? 1 : 0, o.follow ? 1 : 0, num(o.followZoom || 1.6, 2), o.hideEmpty ? 1 : 0].join(' ');
    }
    if (sg !== a.seg) { a.seg = sg; cmd('seg ' + k + ' ' + sg); if (sg === '-') a.segN = -1; }
    if (sg !== '-' && !N.segNative && inp.rt.segN !== a.segN) { // mask baru dari MediaPipe di KLM → 8-bit ke mesin native
      const A = inp.rt.segA, mc = inp.rt.segMask; if (!A || !mc || A.length !== mc.width * mc.height) return;
      a.segN = inp.rt.segN; const b = new Uint8Array(A.length); for (let i = 0; i < A.length; i++) b[i] = A[i] * 255;
      window.klm.send('nengine:segm', k, mc.width, mc.height, b.buffer);
    }
  }
  // input yang sedang dipakai Preview / Program / transisi / overlay, termasuk isi kotak komposisi
  function usedInputs() {
    const S = KM.state, set = new Set();
    const walk = (i, d) => { if (!i || d > 4 || set.has(i)) return; set.add(i); for (const l of i.layers || []) if (l && l.on && l.inputId) walk(KM.getInput(l.inputId), d + 1); };
    for (const id of [S.previewId, S.programId, S.trans && S.trans.fromId, S.trans && S.trans.toId]) if (id) walk(KM.getInput(id), 0);
    for (const ch of S.overlays || []) if (ch && ch.phase !== 'off' && ch.inputId) walk(KM.getInput(ch.inputId), 0);
    if (KM.engine.gridActive && KM.engine.gridActive()) for (const id of KM.engine.gridIds()) walk(KM.getInput(id), 0);
    return set;
  }
  const hasLayers = (inp) => inp.type === 'virtualset' || (inp.layers || []).some((l) => l && l.on && l.inputId);
  function spec(inp) {
    if (!inp) return null;
    if (hasLayers(inp)) { const c = compOf(inp, 0); return c && c.ok ? 'comp' : null; }
    return rawSpec(inp);
  }
  function rawSpec(inp, allowFit) {
    if (!inp) return null;
    if (srcErr.has(nid(inp))) return null;
    // Fase 8: posisi/rotasi (ipos) & efek (fx) dirender native; latar AI menunggu mask pertama dari model segmentasi
    try { if (KM.seg && KM.seg.on(inp) && !segReady(inp)) return null; } catch (e) { return null; }
    const o = inp.opts || {};
    if (inp.type === 'colour') {
      const a = hex(o.color), b = hex(o.color2 || '#000000'); if (!a || !b) return null;
      return 'colour ' + a.join(' ') + ' ' + b.join(' ') + ' ' + ({ linear: 1, radial: 2 }[o.grad] || 0);
    }
    if (inp.type === 'bars') return 'bars';
    if (inp.type === 'camera' && inp.rt.ncam) { const c = cams.get(inp.rt.ncam); return c && c.frames > 0 ? 'cam' : null; }
    if (bridgeOf(inp)) return gSpec(inp); // M3: jembatan universal (Call, Mirroring, Replay, UTC/Score, kamera/layar jalur biasa)
    if (MEDIA_TYPES.has(inp.type)) { const id = mediaIdOf(inp), m = id && media.get(id); return m && m.ok ? 'media' : null; }
    if (inp.type === 'browser' && inp.rt.osr) return inp.rt.winId && wready.has('w' + inp.rt.winId) ? 'media' : null; // offscreen: tekstur GPU langsung
    if (inp.type === 'browser' || inp.type === 'title' || inp.type === 'draw' || inp.type === 'pdf') { const m = media.get(nid(inp)); return m && m.ok ? 'media' : null; }
    if (inp.type === 'mix') return mixSpec(inp); // KLM Native M5: Mix input = komposisi mesin (input terpilih + fade)
    if (inp.type === 'delay') { const s = KM.getInput(inp.opts.src); return s && s.type !== 'delay' && s.id !== inp.id && spec(s) ? 'delay ' + eidOf(s) + ' ' + Math.round(KM.clamp(+inp.opts.ms || 3000, 100, 120000)) : null; } // KLM Native N3: Video Delay
    if (inp.type === 'screen' && /^window:\d+/.test((inp.opts || {}).sourceId || '')) { const m = media.get(nid(inp)); return m && m.ok ? 'media' : null; }
    // KLMCAM: tetap native selama tersambung (jaringan tersendat → mesin menahan frame terakhir). Dulu batas 3 dtk membuat monitor
    // berpindah ke tampilan cadangan lalu kembali = kedip
    if (inp.type === 'klmcam' || (inp.type === 'call' && inp.rt.host)) { const k = kcams.get(kidOf(inp)); return k && k.ok && !k.err && Date.now() - k.last < 30000 ? 'cam' : null; }
    if (inp.type === 'screen') {
      if (!o.sourceId || !/^screen:/.test(o.sourceId) || !inp.rt || !inp.rt.ready) return null;
      if (!scr.has(o.sourceId)) { resolveScreen(o.sourceId); return null; }
      const r = scr.get(o.sourceId); if (!r) return null;
      return 'screen ' + r.x + ' ' + r.y + ' ' + r.w + ' ' + r.h;
    }
    return null;
  }
  const label = (inp) => (inp ? (KM.inputTypes[inp.type] && KM.inputTypes[inp.type].label) || inp.type : '');
  // Mix input: komposisi "X<id>" = input Program milik Mix itu, saat transisi ditambah lapisan input tujuan dengan opasitas
  const mixCompSent = new Map();
  function mixSpec(inp) {
    const MX = KM.mix; if (!MX) return null;
    const t = MX.state(inp), a = KM.getInput(t.from), b = t.to ? KM.getInput(t.to) : null;
    if ((a && (a.type === 'mix' || !spec(a))) || (b && (b.type === 'mix' || !spec(b)))) return null;
    const lay = b && t.k > 0 ? [[eidOf(b), 0, 0, 1, 1, 3, 1, 0, 0, 0, 0, 0, 0, 0, num(t.k, 3), 0, 0, '-', '-', 0, '-', 0, 0, 0, 0].join(',')] : [];
    const line = ['comp', 'X' + nid(inp), a ? eidOf(a) : '-', 3, 0, '-'].concat(lay).join(' ');
    if (mixCompSent.get(inp.id) !== line) { mixCompSent.set(inp.id, line); cmd(line); }
    return 'comp';
  }

  // ---------- apakah monitor bisa ditampilkan native sekarang ----------
  const rawEid = (i) => (i.type === 'browser' && i.rt.osr ? 'w' + i.rt.winId : i.type === 'camera' && i.rt.ncam ? i.rt.ncam : i.type === 'klmcam' || (i.type === 'call' && i.rt.host) ? (bridgeOf(i) ? gidOf(i) : kidOf(i)) : i.type === 'mix' ? 'X' + nid(i) : bridgeOf(i) ? gidOf(i) : MEDIA_TYPES.has(i.type) ? (mediaIdOf(i) || nid(i)) : nid(i));
  const eidOf = (i) => (hasLayers(i) ? 'C' + nid(i) : rawEid(i));
  // ---- komposisi berlapis (Fase 7): Virtual Set & input dengan kotak PiP
  const comps = new Map(); // id komposisi → string perintah terakhir
  const num = (v, d) => (Number.isFinite(+v) ? (+v).toFixed(d == null ? 4 : d).replace(/\.?0+$/, '') || '0' : '0');
  const hex6 = (c) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '').trim()); return m ? m[1].toLowerCase() : '-'; };
  function compOf(inp, depth) {
    if (depth > 3) return null;
    const o = inp.opts || {}, W = KM.settings.width, H = KM.settings.height;
    let base = '-', baseFit = 1, fg = '-', dim = 0;
    if (inp.type === 'virtualset') {
      baseFit = 0; dim = Math.min(0.9, +o.bgDim || 0);
      if (o.bgKind === 'image') { const m = media.get(hashId('b', inp.id + '|' + o.bgUrl)); if (!m || !m.ok) return null; base = hashId('b', inp.id + '|' + o.bgUrl); }
      else if (o.bgKind === 'video') { const m = media.get(hashId('b', inp.id + '|' + o.bgUrl)); if (!m || !m.ok) return null; base = hashId('b', inp.id + '|' + o.bgUrl); }
      else if (o.bgKind !== 'none') { const id = vsBgId(inp), m = media.get(id); if (!m || !m.ok) return null; base = id; }
      if (o.fgUrl) { const id = hashId('f', inp.id + '|' + o.fgUrl), m = media.get(id); if (!m || !m.ok) return null; fg = id; }
    } else {
      if (!rawSpec(inp, true)) return null;
      base = rawEid(inp); baseFit = 3; // latar = input itu sendiri dengan posisinya (ipos)
    }
    const toks = [];
    for (const l of inp.layers || []) {
      if (!l || !l.on || !l.inputId) continue;
      const li = KM.getInput(l.inputId); if (!li || li === inp) continue;
      let src;
      if (hasLayers(li)) { const c = compOf(li, depth + 1); if (!c || !c.ok) return null; src = 'C' + nid(li); }
      else { if (!(l.fit ? rawSpec(li, true) : rawSpec(li))) return null; src = rawEid(li); }
      const fit = l.fit === 'fit' ? 1 : l.fit === 'stretch' ? 2 : l.fit ? 0 : 3; // 3 = kotak lama: ikut posisi input sumber
      let lab = '-', lx = 0, ly = 0, lw = 0, lh = 0;
      if (l.label) { const L = labelImg(l, l.w * W, l.h * H, W / 1920); if (!L) return null; lab = L.id; lx = l.x + L.x / W; ly = l.y + L.y / H; lw = L.w / W; lh = L.h / H; }
      toks.push([src, num(l.x), num(l.y), num(l.w), num(l.h), fit, num(l.zoom || 1), num(l.px || 0), num(l.py || 0), num(l.cropL || 0), num(l.cropR || 0), num(l.cropT || 0), num(l.cropB || 0), l.flip ? 1 : 0,
        num(l.op == null ? 1 : l.op), num(l.rad || 0), num(l.bw || 0, 2), (l.bw ? hex6(l.bc || '#ffffff') : '-'), hex6(l.bg), num(l.sh || 0, 2), lab, num(lx), num(ly), num(lw), num(lh), num(l.rot || 0, 2)].join(','));
    }
    const line = ['comp', 'C' + nid(inp), base, baseFit, num(dim, 3), fg].concat(toks).join(' ');
    const id = 'C' + nid(inp);
    if (comps.get(id) !== line && running && ready) { comps.set(id, line); cmd(line); }
    return { ok: true, id };
  }
  // label kotak: dirender sekali (teks, warna, ukuran) → gambar kecil di mesin native
  const labels = new Map();
  function labelImg(l, w, h, k) {
    const fs = Math.max(11 * k, Math.min(h * 0.085, 34 * k)), pad = fs * 0.55;
    const key = l.label + '|' + (l.bc && l.bw ? l.bc : '#ff7a1a') + '|' + Math.round(fs * 10) + '|' + Math.round(w);
    const id = hashId('lb', key); let L = labels.get(id);
    if (L) return L.ok ? L : null;
    const c = document.createElement('canvas'), g = c.getContext('2d');
    g.font = '700 ' + fs + 'px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
    const tw = Math.min(g.measureText(l.label).width, w - pad * 4), bw = Math.ceil(tw + pad * 2.4), bh = Math.ceil(fs * 1.75);
    c.width = Math.max(2, bw); c.height = Math.max(2, bh);
    g.font = '700 ' + fs + 'px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillStyle = 'rgba(8,10,14,.78)'; g.beginPath(); if (g.roundRect) g.roundRect(0, 0, bw, bh, bh * 0.22); else g.rect(0, 0, bw, bh); g.fill();
    g.fillStyle = l.bc && l.bw ? l.bc : '#ff7a1a'; g.fillRect(0, 0, Math.max(2, fs * 0.16), bh);
    g.fillStyle = '#fff'; g.fillText(l.label, pad * 1.2, bh / 2 + fs * 0.04, tw);
    L = { id, ok: false, x: pad, y: h - bh - pad, w: bw, h: bh }; labels.set(id, L);
    try { const d = g.getImageData(0, 0, c.width, c.height); window.klm.send('nengine:raster', id, c.width, c.height, d.data.buffer); media.set(id, { sig: 'label', kind: 'raster', owner: '', ok: false, err: '', keep: true, onok: () => { L.ok = true; } }); } catch (e) {}
    return null;
  }
  N.debug = () => ({ comps: [...comps.values()], media: [...media.entries()].map(([k, m]) => k + ':' + m.kind + ':' + (m.ok ? 'ok' : m.err || '…')), pgm: bus.pgm.id, ovl: ovlSent, restarts: N.restarts || 0 });
  const vsSig = (o) => JSON.stringify([o.bgKind, o.bg, o.colour, o.caption]);
  const vsBgId = (inp) => hashId('vs', inp.id + '|' + vsSig(inp.opts || {}));
  // ---- overlay (Fase 7): sama dengan drawOverlays mesin JS, tanpa mengubah keadaan saluran
  let ovlSent = '';
  function ovlState() {
    const S = KM.state, now = KM.now(), out = [];
    for (let n = 0; n < (S.overlays || []).length; n++) {
      const ch = S.overlays[n]; if (!ch || ch.phase === 'off' || !ch.inputId) continue;
      const inp = KM.getInput(ch.inputId); if (!inp) continue;
      if (!spec(inp)) return { why: 'overlay ' + label(inp) };
      const fx = KM.settings.overlayFx[n] || { type: 'fade', dur: 400 }, isTitle = inp.type === 'title';
      const dur = fx.type === 'cut' || isTitle ? 0 : fx.dur;
      let p = 1;
      if (ch.phase === 'in') p = dur ? Math.min(1, (now - ch.t0) / dur) : 1;
      else if (ch.phase === 'out') p = isTitle ? 1 : (dur ? Math.max(0, 1 - (now - ch.t0) / dur) : 0);
      const e = KM.ease(KM.clamp(p, 0, 1)), type = isTitle ? 'cut' : fx.type;
      let a = 1, dx = 0, dy = 0, clip = 1, z = 1;
      if (type === 'fade') a = e; else if (type === 'slide') dx = 1 - e; else if (type === 'slideup') dy = 1 - e; else if (type === 'wipe') clip = e;
      else if (type === 'zoom') { a = e; z = Math.max(0.01, e); }
      if (a > 0.001 && clip > 0.001) out.push([eidOf(inp), num(a, 3), num(dx, 4), num(dy, 4), num(clip, 4)].concat(z !== 1 ? [num(z, 4)] : []).join(','));
    }
    return { line: 'ovl' + (out.length ? ' ' + out.join(' ') : '') };
  }
  const TR_NATIVE = new Set(['fade', 'cut', 'merge', 'wipe', 'wipeup', 'slide', 'slideup', 'fly', 'zoom', 'crosszoom', 'circle', 'barn', 'cube', 'dip', 'dipwhite', 'blur']);
  // ---- Fase 9: stinger — video diputar di halaman offscreen transparan (proses utama), teksturnya masuk mesin native
  const STING_TYPES = new Set(['video', 'urlvideo']);
  const stSlot = (tr) => (tr && tr.type === 'stinger1' ? 0 : tr && tr.type === 'stinger2' ? 1 : -1);
  function stingerSrc(slot) {
    const sg = (KM.settings.stingers || [])[slot], inp = sg && KM.getInput(sg.inputId);
    if (!inp || !STING_TYPES.has(inp.type)) return '';
    const u = (inp.opts || {}).url || '', lp = localPath(u);
    return lp ? 'file:' + lp : isHttp(u) ? u : '';
  }
  function stingerSync() {
    for (let i = 0; i < 2; i++) {
      const src = stingerSrc(i), st = sting[i];
      if (src === st.src) continue;
      st.src = src; st.ok = false;
      if (!src) { window.klm.invoke('stinger:drop', i).catch(() => {}); continue; }
      st.wait = true;
      window.klm.invoke('stinger:prep', i, src, KM.settings.width, KM.settings.height, KM.settings.fps || 30)
        .then((r) => { if (st.src === src) { st.ok = !!(r && r.ok); st.dur = r && r.dur > 0 ? +r.dur : 0; st.wait = false; if (!st.ok && r && r.err) console.warn('[nengine] stinger', i, r.err); } })
        .catch(() => { if (st.src === src) { st.ok = false; st.wait = false; } });
    }
  }
  /** durasi video stinger menurut halaman offscreen (detik) — cadangan bila pemutar input belum tahu durasinya */
  N.stingerDur = (slot) => { const st = sting[slot]; return st && st.ok && st.dur > 0 ? st.dur : 0; };
  function stingerReady(tr) {
    const i = stSlot(tr); if (i < 0 || !tr.stingerId) return false;
    const st = sting[i]; return st.ok && st.src && st.src === stingerSrc(i) && uready.has('k' + i);
  }
  // tanpa memperhitungkan grafis UTC
  function pgmBaseWhy() {
    const S = KM.state;
    const ov = ovlState(); if (ov.why) return ov.why;
    if (S.trans) {
      if (!TR_NATIVE.has(S.trans.type) && !stingerReady(S.trans)) return 'transisi ' + S.trans.type;
      for (const id of [S.trans.fromId, S.trans.toId]) { const i = KM.getInput(id); if (id && !spec(i)) return 'sumber ' + label(i); }
    }
    if (!S.programId) return '';
    const inp = KM.getInput(S.programId);
    return spec(inp) ? '' : 'sumber ' + label(inp);
  }
  function utcWhy(ids) {
    if (!ids.length) return '';
    if (utcErr) return 'grafis UTC: ' + utcErr;
    if (!utcWant) return 'grafis UTC ON AIR';
    for (const id of ids) {
      if (!KM.utc.layerGpu(id)) return 'grafis UTC jalur CPU (zero-copy mati)';
      if (!uready.has(id)) return 'menunggu grafis UTC';
    }
    return '';
  }
  // ---- Fase 9: grid Preview = komposisi kotak (sumber + label + tally) di ukuran kanvas Preview (rasio panel)
  let gridSent = '';
  const gridLabels = new Map();
  function gridLabel(text, fs, maxW) {
    const g0 = document.createElement('canvas').getContext('2d'); g0.font = '700 ' + fs + 'px Plus Jakarta Sans, sans-serif';
    const tw = Math.max(4, Math.round(Math.min(maxW - 8, g0.measureText(text).width + fs))), th = Math.max(4, Math.round(fs * 1.6));
    const id = hashId('gl', text + '|' + fs + '|' + tw); let L = gridLabels.get(id);
    if (L) return L.ok ? L : null;
    L = { id, ok: false, w: tw, h: th }; gridLabels.set(id, L);
    const c = document.createElement('canvas'); c.width = tw; c.height = th; const g = c.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,.62)'; g.fillRect(0, 0, tw, th);
    g.font = '700 ' + fs + 'px Plus Jakarta Sans, sans-serif'; g.fillStyle = '#fff'; g.fillText(text, fs * 0.5, th - fs * 0.5, Math.max(1, maxW - fs));
    try { const d = g.getImageData(0, 0, tw, th); window.klm.send('nengine:raster', id, tw, th, d.data.buffer); media.set(id, { sig: 'label', kind: 'raster', owner: '', ok: false, err: '', keep: true, onok: () => { L.ok = true; } }); } catch (e) {}
    return null;
  }
  const fillTok = (x, y, w, h, col) => ['-', num(x), num(y), num(w), num(h), 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, '-', col, 0, '-', 0, 0, 0, 0].join(',');
  function gridComp() {
    const E = KM.engine, S = KM.state, ids = E.gridIds();
    if (!ids.length) return 'grid Preview kosong';
    const pw = E.prev.width, ph = E.prev.height; if (pw < 16 || ph < 16) return 'grid belum siap';
    const cells = E.gridLayout(ids.length, pw, ph), arG = (KM.settings.width || 16) / (KM.settings.height || 9);
    const fs = Math.max(10, Math.round(Math.min(cells[0].h, cells[0].w / arG) * 0.09));
    const toks = [fillTok(0, 0, 1, 1, '15181e')];
    for (let i = 0; i < ids.length; i++) {
      const inp = KM.getInput(ids[i]), c = cells[i];
      if (!spec(inp)) return 'grid: sumber ' + label(inp);
      const L = gridLabel(KM.inputNum(inp) + '  ' + inp.title, fs, c.w); if (!L) return 'menyiapkan label grid';
      toks.push([eidOf(inp), num(c.x / pw), num(c.y / ph), num(c.w / pw), num(c.h / ph), 3, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, '-', '000000', 0,
        L.id, num(c.x / pw), num((c.y + c.h - L.h) / ph), num(L.w / pw), num(L.h / ph)].join(','));
      const tl = ids[i] === S.previewId ? '22c55e' : E.live.has(ids[i]) ? 'ef4444' : null;
      if (tl) {
        const lw = Math.max(2, Math.round(Math.min(c.h, c.w / arG) * 0.025)), X = c.x / pw, Y = c.y / ph, Wc = c.w / pw, Hc = c.h / ph, lx = lw / pw, ly = lw / ph;
        toks.push(fillTok(X, Y, Wc, ly, tl), fillTok(X, Y + Hc - ly, Wc, ly, tl), fillTok(X, Y, lx, Hc, tl), fillTok(X + Wc - lx, Y, lx, Hc, tl));
      }
    }
    const line = ['comp', 'Gpv', '-', 1, 0, '-'].concat(toks).join(' ');
    if (line !== gridSent) { gridSent = line; cmd(line); }
    const bs = Math.round(pw) + ' ' + Math.round(ph);
    if (bs !== bsizeSent) { bsizeSent = bs; cmd('bsize pvw ' + bs); }
    return '';
  }
  function pvwWhy() {
    const S = KM.state, E = KM.engine;
    if (E.gridActive && E.gridActive()) return gridComp();
    if (!S.previewId) return '';
    const inp = KM.getInput(S.previewId);
    return spec(inp) ? '' : 'sumber ' + label(inp);
  }
  // menu, dialog, dropdown, toast besar di atas monitor → monitor native disembunyikan (jendela native selalu paling atas)
  // elemen melayang (menu tarik-turun, menu klik kanan, dialog) yang sedang tampil — dicek lewat kotak, bukan hanya
  // titik sampel (menu kecil di sudut monitor dulu lolos dari 9 titik sampel sehingga tertutup jendela native)
  const FLOAT_SEL = '.ddm, .ctx, .modal-bg';
  let flAt = -1, flC = [];
  function floats() {
    const t = performance.now(); if (t - flAt < 12) return flC; // dipakai berkali-kali dalam satu frame
    flAt = t;
    // tanpa menu / menu klik kanan / dialog terbuka → tidak membaca ukuran apa pun. Dulu getBoundingClientRect tiap 80 ms
    // memaksa tata letak ulang di luar jadwal frame (tercatat ±50–130 ms saat tampilan sedang berubah)
    if (!document.querySelector('.modal-bg, .ctx, .dd.open, .dd:hover')) { flC = []; return flC; }
    const out = []; flC = out;
    for (const el of document.querySelectorAll(FLOAT_SEL)) { const r = el.getBoundingClientRect(); if (r.width >= 2 && r.height >= 2) out.push(r); } // display:none → 0×0
    return out;
  }
  const hits = (fl, L, T, R, B) => fl.some((f) => f.left < R - 1 && f.right > L + 1 && f.top < B - 1 && f.bottom > T + 1);
  function covered(cv) {
    const r = cv.getBoundingClientRect(); if (r.width < 8 || r.height < 8) return true;
    if (hits(floats(), r.left, r.top, r.right, r.bottom)) return true;
    for (const fx of [0.04, 0.5, 0.96]) for (const fy of [0.04, 0.5, 0.96]) {
      const t = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
      if (!t || (t !== cv && !(t.closest && t.closest('.cwrap') === cv.parentElement))) return true;
    }
    return false;
  }
  function rectOf(cv) {
    const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    const x = Math.round(r.left * d), y = Math.round(r.top * d), w = Math.round(r.right * d) - x, h = Math.round(r.bottom * d) - y;
    return x + ' ' + y + ' ' + w + ' ' + h;
  }

  // ---------- kartu daftar input native (Fase 10) ----------
  // Tiap kartu yang sumbernya bisa digambar mesin native mendapat jendela kecil di atas thumbnail-nya, digambar mesin native
  // setiap frame (semulus Preview/Program, tanpa beban thread utama KLM). Lencana kartu dikirim sebagai gambar raster.
  const cards = new Map(); // id kartu → { want, shown, hideAt, line, cov, ovl, ovlSig, mv, mAt }
  N.cards = cards;
  const cidOf = (inp) => 'q' + String(inp.id).replace(/[^\w]/g, '').slice(0, 30);
  N.cardOn = (inp) => { const c = inp && cards.get(cidOf(inp)); return !!(c && c.shown && c.want); };
  function scrollBox(el) { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowY; if (o === 'auto' || o === 'scroll' || o === 'hidden') return p; } return null; }
  function cardCovered(th, L, T, R, B) { // menu / dialog / tooltip besar di atas kartu → kartu kembali ke tampilan biasa
    if (hits(floats(), L, T, R, B)) return true;
    for (const fx of [0.08, 0.5, 0.92]) for (const fy of [0.1, 0.5, 0.9]) {
      const t = document.elementFromPoint(L + (R - L) * fx, T + (B - T) * fy);
      if (!t || !(t === th || th.contains(t))) return true;
    }
    return false;
  }
  const iconImg = new Map(); // ikon jenis input (SVG kartu) → gambar untuk lencana raster
  function iconOf(svg, color) {
    const key = svg.outerHTML + color; let e = iconImg.get(key); if (e) return e;
    e = { ok: false, img: new Image() }; iconImg.set(key, e);
    const x = svg.cloneNode(true); x.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); x.setAttribute('width', '26'); x.setAttribute('height', '26');
    e.img.onload = () => { e.ok = true; }; e.img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(x.outerHTML.replace(/currentColor/g, color));
    return e;
  }
  function rrect(g, x, y, w, h, r) { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
  // lencana kartu (gradasi atas, nomor, LIVE/PVW, ikon jenis) persis dari tata letak DOM kartu → raster ke mesin native
  function cardOverlay(c, card, w, h, d) {
    // kunci murah (ukuran, kelas LIVE/PVW, nomor): sama → lencana tidak berubah, lewati getComputedStyle per elemen tiap frame
    // (dicek ulang penuh tiap ±2 detik untuk perubahan tema/warna)
    const qk = w + 'x' + h + '|' + card.className + '|' + (card._num ? card._num.textContent : '');
    if (c.ovlSig && qk === c.qk && frameN - c.qAt < 60) { const m = media.get(c.ovl); return m && m.ok ? c.ovl : (c.ovlPrev || '-'); }
    c.qk = qk; c.qAt = frameN;
    const th = card._th, tr = th.getBoundingClientRect(), els = [...th.querySelectorAll('.num,.tly,.typ')];
    const parts = els.map((el) => { const cs = getComputedStyle(el); if (cs.display === 'none') return null; const r = el.getBoundingClientRect(); return { el, cs, r, cls: el.className }; }).filter(Boolean);
    let pend = false;
    const sig = w + 'x' + h + '|' + parts.map((p) => {
      const ic = p.cls.includes('typ') && p.el.querySelector('svg'); const io = ic ? iconOf(ic, p.cs.color) : null; if (io && !io.ok) pend = true;
      return p.cls + ':' + p.el.textContent + ':' + p.cs.backgroundColor + ':' + Math.round(p.r.left - tr.left) + ',' + Math.round(p.r.top - tr.top) + ',' + Math.round(p.r.width) + ':' + (io && io.ok ? 1 : 0);
    }).join('|');
    if (sig === c.ovlSig) { const m = media.get(c.ovl); return m && m.ok ? c.ovl : (c.ovlPrev || '-'); }
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d');
    const sx = w / tr.width, sy = h / tr.height; g.scale(sx, sy);
    // (tanpa gradasi gelap di atas — gambar kartu bersih)
    for (const p of parts) {
      const x = p.r.left - tr.left, y = p.r.top - tr.top, bw = p.r.width, bh = p.r.height;
      g.fillStyle = p.cs.backgroundColor; rrect(g, x, y, bw, bh, parseFloat(p.cs.borderTopLeftRadius) || 0); g.fill();
      g.fillStyle = p.cs.color; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (p.cls.includes('typ')) { const ic = p.el.querySelector('svg'); const io = ic && iconOf(ic, p.cs.color); if (io && io.ok) { const s = Math.min(bw, bh) * 0.65; g.drawImage(io.img, x + (bw - s) / 2, y + (bh - s) / 2, s, s); } else { g.font = p.cs.font; g.fillText(p.el.textContent || '', x + bw / 2, y + bh / 2 + 0.5); } continue; }
      let t = p.el.textContent || ''; if (!t && p.cls.includes('tly')) { const a = getComputedStyle(p.el, '::after').content; t = a && a !== 'none' ? a.replace(/^["']|["']$/g, '') : ''; g.font = '800 ' + (parseFloat(p.cs.fontSize) || 9.5) + 'px ' + p.cs.fontFamily; }
      else g.font = p.cs.fontWeight + ' ' + p.cs.fontSize + ' ' + p.cs.fontFamily;
      g.fillText(t, x + bw / 2, y + bh / 2 + 0.5);
    }
    const id = hashId('cv', c.id + '|' + sig);
    try { const dd = g.getImageData(0, 0, w, h); window.klm.send('nengine:raster', id, w, h, dd.data.buffer); } catch (e) { return '-'; }
    if (c.ovl && c.ovl !== id && media.get(c.ovl) && media.get(c.ovl).ok) c.ovlPrev = c.ovl; // lencana lama tetap tampil sampai yang baru siap
    const prev = c.ovlPrev;
    media.set(id, { sig: 'card', kind: 'raster', owner: '', ok: false, err: '', keep: true, onok: () => { if (prev && prev !== id) { cmd('del ' + prev); media.delete(prev); if (c.ovlPrev === prev) c.ovlPrev = ''; } } });
    c.ovl = id; c.ovlSig = pend ? '' : sig; // ikon belum termuat → dibuat ulang saat siap
    return c.ovlPrev || '-';
  }
  function cardSync(geo) {
    const on = KM.settings.nativeCards !== false && !document.hidden, d = window.devicePixelRatio || 1, seen = new Set();
    const px = (v) => Math.round(v * d);
    for (const inp of KM.state.inputs) {
      const card = inp.rt.card, cid = cidOf(inp); seen.add(cid);
      let c = cards.get(cid); if (!c) { c = { id: cid, want: false, shown: false, hideAt: -1, line: '', cov: false, ovl: '', ovlSig: '', mv: -1, mAt: 0 }; cards.set(cid, c); }
      let line = '';
      if (on && card && card.isConnected && card._th && spec(inp)) {
        const r = card._th.getBoundingClientRect();
        const sb = card._sbox || (card._sbox = scrollBox(card)), br = sb ? sb.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        const L = Math.max(r.left, br.left, 0), T = Math.max(r.top, br.top, 0), R = Math.min(r.right, br.right, innerWidth), B = Math.min(r.bottom, br.bottom, innerHeight);
        if (r.width >= 8 && r.height >= 8 && R - L >= 4 && B - T >= 4) {
          if (geo || !c.want) c.cov = cardCovered(card._th, L, T, R, B);
          if (!c.cov) {
            const x = px(r.left), y = px(r.top), w = px(r.right) - x, h = px(r.bottom) - y, cx = px(L), cy = px(T), cw = px(R) - cx, ch = px(B) - cy;
            const ov = cardOverlay(c, card, w, h, d);
            if (frameN - c.mAt >= 3) { // meter audio (±20×/detik) — sama dengan meter kartu biasa
              c.mAt = frameN; const st = KM.audio && KM.audio.strips && KM.audio.strips.get(inp.id);
              if (st && KM.inputs.hasAudio(inp)) { const m = KM.audio.readMeter(st.meter); const db = KM.audio.toDb(Math.max(m.peakL, m.peakR)); c.mv = Math.round(KM.clamp((db + 60) / 60, 0, 1) * 50) / 50; } else c.mv = -1;
            }
            const md = KM.inputs.media(inp); const pv = md && md.duration && isFinite(md.duration) ? num(md.currentTime / md.duration, 3) : -1;
            line = ['card', cid, eidOf(inp), x, y, w, h, cx, cy, cw, ch, ov || '-', c.mv, pv, num(d, 2)].join(' ');
          }
        }
      }
      if (line) { c.hideAt = -1; if (line !== c.line) { c.line = line; cmd(line); } c.want = true; }
      else if (c.want) { c.want = false; c.hideAt = frameN + 2; if (inp.rt) inp.rt.thumbAt = 0; } // tampilan biasa digambar dulu, jendela native disembunyikan 2 frame kemudian
      if (c.hideAt >= 0 && frameN >= c.hideAt) { c.hideAt = -1; c.line = ''; cmd('card ' + cid + ' - 0 0 0 0 0 0 0 0 - -1 -1 1'); }
    }
    for (const [cid, c] of cards) if (!seen.has(cid)) { cmd('cardoff ' + cid); if (c.ovl) { cmd('del ' + c.ovl); media.delete(c.ovl); } cards.delete(cid); }
  }

  // menu dibuka → jendela native yang tertimpa LANGSUNG disembunyikan (dicek ±12×/detik di luar frame mesin JS;
  // di mode diam mesin JS hanya 6 fps + cek tiap 3 frame + jeda 2 frame → menu sempat tertutup hampir 1 detik)
  function coverTick() {
    if (!running || !ready || document.hidden) return;
    const fl = floats(); if (!fl.length) return;
    let any = false;
    for (const k of ['pvw', 'pgm']) {
      const b = bus[k], cv = document.getElementById(k); if (!cv || (!b.want && !b.shown) || b.cov) continue;
      const r = cv.getBoundingClientRect();
      if (hits(fl, r.left, r.top, r.right, r.bottom)) { b.cov = true; b.want = false; N[k] = false; b.hideAt = -1; b.rect = ''; cmd('rect ' + k + ' 0 0 0 0 0'); any = true; }
    }
    for (const inp of KM.state.inputs) {
      const c = cards.get(cidOf(inp)), th = inp.rt && inp.rt.card && inp.rt.card._th; if (!c || !c.want || !th) continue;
      const r = th.getBoundingClientRect();
      if (hits(fl, r.left, r.top, r.right, r.bottom)) { c.cov = true; c.want = false; c.hideAt = -1; c.line = ''; inp.rt.thumbAt = 0; cmd('card ' + c.id + ' - 0 0 0 0 0 0 0 0 - -1 -1 1'); any = true; }
    }
    if (any && KM.engine) { KM.engine.dirtyAt = KM.now(); try { KM.engine.render(); } catch (e) {} } // kanvas biasa langsung digambar ulang
  }
  N.coverTick = coverTick;

  // ---------- sinkron tiap frame mesin JS ----------
  function sync() {
    if (!running || !ready) return;
    frameN++;
    const S = KM.state, st = KM.settings;
    const o = st.width + ' ' + st.height + ' ' + st.fps;
    if (o !== out) { out = o; cmd('out ' + o); }
    // sumber yang dipakai Preview / Program / transisi
    const need = new Map();
    // kamera native: id mesin = id kamera (sudah dibuka lewat camOpen, tidak dikirim sebagai "src")
    const eid = (i) => (hasLayers(i) ? 'C' + nid(i) : rawEid(i));
    // input yang dipakai (langsung, isi Mix, MultiView / monitor luar / rekam ISO di mesin) → sumbernya harus terbuka di mesin
    const addI = (i, d) => {
      if (!i || d > 4) return; const s = spec(i); if (!s) return; need.set(eid(i), s);
      if (d > 0 && hasLayers(i)) addCompSrcs(i, need, 0);
      if (i.type === 'mix' && KM.mix) { const t = KM.mix.state(i); addI(KM.getInput(t.from), d + 1); if (t.to) addI(KM.getInput(t.to), d + 1); }
      if (i.type === 'delay') addI(KM.getInput(i.opts.src), d + 1);
    };
    const add = (id) => addI(id && KM.getInput(id), 0);
    add(S.previewId); add(S.programId); if (S.trans) { add(S.trans.fromId); add(S.trans.toId); }
    if (mons.size) { if ([...mons.values()].some((m) => m.src === 'MV')) S.inputs.slice(0, 8).forEach((i) => addI(i, 1)); for (const m of mons.values()) if (m.inp) addI(KM.getInput(m.inp), 1); }
    for (const x of outs.values()) if (x.isoInp) addI(KM.getInput(x.isoInp), 1);
    for (const [k, s] of need) if (s !== 'cam' && s !== 'media' && s !== 'comp' && srcSent.get(k) !== s) { srcSent.set(k, s); cmd('src ' + k + ' ' + s); }
    // overlay & sumbernya
    { const ov = ovlState(); if (ov.line) { for (const ch of S.overlays || []) { const i = ch && ch.phase !== 'off' && KM.getInput(ch.inputId); if (i && !hasLayers(i)) { const sp = rawSpec(i); if (sp && sp !== 'cam' && sp !== 'media' && srcSent.get(rawEid(i)) !== sp) { srcSent.set(rawEid(i), sp); cmd('src ' + rawEid(i) + ' ' + sp); } need.set(rawEid(i), sp || 'x'); } } if (ov.line !== ovlSent) { ovlSent = ov.line; cmd(ov.line); } } }
    // sumber di dalam kotak komposisi (Virtual Set / PiP) juga harus terbuka
    for (const id of [S.previewId, S.programId]) { const i = id && KM.getInput(id); if (i && hasLayers(i)) addCompSrcs(i, need, 0); }
    mediaSync();
    for (const k of [...srcSent.keys()]) if (!need.has(k)) { srcSent.delete(k); cmd('del ' + k); }
    const idOf = (id) => { const i = id && KM.getInput(id); return i && (need.has(eid(i)) || (hasLayers(i) && spec(i))) ? eid(i) : '-'; };
    // posisi / efek / latar AI tiap input yang dipakai (Fase 8)
    for (const i of usedInputs()) if (!hasLayers(i) || i.type !== 'virtualset') attrSync(i);
    // transisi: otomatis dikirim sekali (mesin native menghitung waktunya sendiri); T-bar manual dikirim posisinya
    stingerSync();
    const tr = S.trans, ttype = tr && TR_NATIVE.has(tr.type) && tr.type !== 'cut' ? tr.type : 'fade', sl = stSlot(tr);
    if (tr && !tr.manual && sl >= 0 && stingerReady(tr)) {
      const k = tr.fromId + '>' + tr.toId + '@' + tr.t0;
      if (k !== transKey) { // video stinger mulai diputar bersamaan dengan transisi (suara tetap dari input stinger di mixer)
        transKey = k; stPlaying = sl; window.klm.send('stinger:play', sl);
        cmd('trans ' + Math.max(1, Math.round(tr.dur || 1)) + ' ' + idOf(tr.fromId) + ' ' + idOf(tr.toId) + ' stinger k' + sl + ' ' + Math.max(0, Math.round(tr.cut || 500)));
      }
    } else if (tr && !tr.manual && TR_NATIVE.has(tr.type)) {
      const k = tr.fromId + '>' + tr.toId + '@' + tr.t0;
      if (k !== transKey) { transKey = k; cmd('trans ' + Math.max(1, Math.round(tr.type === 'cut' ? 1 : tr.dur || 1)) + ' ' + idOf(tr.fromId) + ' ' + idOf(tr.toId) + ' ' + ttype); }
    } else if (tr && tr.manual) {
      const v = Math.round(KM.clamp(tr.p || 0, 0, 1) * 1000) + ' ' + idOf(tr.fromId) + ' ' + idOf(tr.toId) + ' ' + ttype;
      if (v !== tbarSent) { tbarSent = v; cmd('tbar ' + v); }
    } else {
      if (tbarSent) { tbarSent = ''; cmd('tbar off'); }
      if (stPlaying >= 0 && !tr) { window.klm.send('stinger:stop', stPlaying); stPlaying = -1; }
      transKey = tr ? transKey : '';
    }
    // Fade To Black: alpha hitam paling atas (di atas grafis UTC, sama dengan mesin JS)
    { const f = S.ftb, v = f ? num(KM.clamp(f.v || 0, 0, 1), 3) : '0'; if (v !== ftbSent) { ftbSent = v; cmd('ftb ' + v); } }
    // grafis UTC: tekstur lapisan diminta dari proses utama selama Program bisa ditampilkan native
    const base = pgmBaseWhy(), U = KM.utc;
    const uw = !base && !utcErr && !!(U && U.zc && U.zc.on && U.dskIds);
    if (uw !== utcWant) { utcWant = uw; window.klm.send('nengine:utc', uw); if (!uw) { uready.clear(); ulaySent = null; } }
    const ids = utcWant ? U.dskIds() : [];
    if (utcWant) { const l = ids.join(',') || '-'; if (l !== ulaySent) { ulaySent = l; cmd('ulay ' + l); } }
    const pgWhy = base || utcWhy(U && U.dskIds ? (utcWant ? ids : U.dskIds()) : []);
    if (outs.size) { const w = base || utcWhy(ids); if (w && w !== 'menunggu grafis UTC' && w !== warnedWhy) { warnedWhy = w; KM.toast('⚠ Output native: ' + w + ' — bagian itu tidak ikut terekam/tersiar', 'warn', 8000); } if (!w) warnedWhy = ''; }
    const pg = idOf(S.programId), pv = idOf(S.previewId);
    if (!tr && pg !== bus.pgm.id) { bus.pgm.id = pg; cmd('pgm ' + pg); }
    const grid = KM.engine.gridActive && KM.engine.gridActive();
    if (!grid && bsizeSent !== '0 0' && bsizeSent !== '') { bsizeSent = '0 0'; cmd('bsize pvw 0 0'); }
    const pvId = grid ? 'Gpv' : pv;
    if (pvId !== bus.pvw.id) { bus.pvw.id = pvId; cmd('pvw ' + pvId); }
    // tampil / sembunyi + posisi (posisi & tutupan dicek tiap 3 frame; alasan tiap frame)
    const geo = frameN % 3 === 0;
    for (const k of ['pvw', 'pgm']) {
      const b = bus[k], cv = document.getElementById(k);
      const why = !cv ? 'tidak ada kanvas' : document.hidden ? 'jendela tersembunyi' : (k === 'pgm' ? pgWhy : pvwWhy());
      let want = !why;
      if (want && geo) b.cov = covered(cv);
      if (want && b.cov) want = false;
      N.why[k] = why || (b.cov ? 'tertutup menu/dialog' : '');
      if (want) {
        b.hideAt = -1;
        const r = geo || !b.want ? rectOf(cv) : b.rect;
        if (!b.want || r !== b.rect) { b.rect = r; cmd('rect ' + k + ' ' + r + ' 1'); }
        b.want = true;
        if (b.shown) N[k] = true; // jendela native masih tampil (batal disembunyikan) → JS boleh berhenti lagi
      } else if (b.want) {
        // JS kembali menggambar dulu (flag mati sekarang), jendela native baru disembunyikan 2 frame kemudian
        b.want = false; N[k] = false; b.hideAt = frameN + 2;
      }
      if (b.hideAt >= 0 && frameN >= b.hideAt) { b.hideAt = -1; b.rect = ''; cmd('rect ' + k + ' 0 0 0 0 0'); }
    }
    try { cardSync(geo); } catch (e) { console.warn('[nengine] kartu', e); }
  }

  function onEv(s) {
    const sp = s.indexOf(' '), t = sp < 0 ? s : s.slice(0, sp), rest = sp < 0 ? '' : s.slice(sp + 1);
    if (t === 'segmodel') { const ok = rest.startsWith('ok'); N.segNative = ok; N.segInfo = rest.slice(ok ? 3 : 4); if (!ok) console.warn('[nengine] Latar AI native tidak tersedia:', N.segInfo); attrSent.clear(); KM.changed('nengine'); }
    else if (t === 'ready') { if (!running || autoOff(rest)) return; N.mixReset(); ready = true; if (teleOn) setTimeout(() => cmd('tele 1'), 0); N.segNative = false; N.state = 'ready'; N.adapter = rest; resetSent(); KM.changed('nengine'); camReopen(); for (const k of kcams.values()) k.ok = false; kSync(); }
    else if (t === 'shown' && bus[rest]) { bus[rest].shown = true; N[rest] = bus[rest].want; }
    else if (t === 'hidden' && bus[rest]) { bus[rest].shown = false; N[rest] = false; }
    else if ((t === 'shown' || t === 'hidden') && rest.startsWith('c:')) { const c = cards.get(rest.slice(2)); if (c) { c.shown = t === 'shown'; if (c.shown) UI_cardLive(rest.slice(2)); } }
    else if (t === 'wheel') { const a = rest.split(' '); if (a[0].startsWith('c:')) { const inp = cardInp(a[0].slice(2)), card = inp && inp.rt.card, sb = card && (card._sbox || scrollBox(card)); if (sb) sb.scrollBy({ top: -(+a[1] || 0) / 120 * 80 }); } }
    else if (t === 'srcerr') { const id = rest.split(' ')[0]; const m = media.get(id); if (m) { m.ok = false; m.err = rest.slice(id.length + 1); } else { srcErr.add(id); srcSent.delete(id); } KM.log && KM.log('mesin native: ' + rest); }
    else if (t === 'alvl') mixLvl(rest);
    else if (t === 'aloud') loudEv(rest);
    else if (t === 'oresumed') { if (KM.rec && KM.rec.adoptOuts) KM.rec.adoptOuts(); KM.toast('Mesin native dijalankan ulang saat tampilan tidak ada — rekaman/live dilanjutkan otomatis', 'warn', 8000); }
    else if (t === 'afxgr') { N.fxGr.clear(); if (rest !== '-') for (const part of rest.split(';')) { const i = part.indexOf(':'); if (i < 0) continue; const tg = part.slice(0, i) === '#0' ? '_master' : part.slice(0, i); for (const kv of part.slice(i + 1).split(',')) { const [k, v] = kv.split('='); if (k) N.fxGr.set(tg + ':' + k, (+v || 0) / 10); } } }
    else if (t.startsWith('vst')) { if (KM.vst && KM.vst.engEv) KM.vst.engEv(t, rest); }
    else if (t === 'airok' || t === 'airerr') { if (t === 'airerr') console.warn('[nengine] IR', rest); }
    else if (t === 'aok' || t === 'aerr') { const a = rest.split(' '); if (t === 'aerr') { console.warn('[nengine] audio', rest); mixErr.set(a[0], rest.slice(a[0].length + 1)); if (/^out\d/.test(a[0])) aoutErr(+a[0].slice(3), rest.slice(a[0].length + 1)); } else { mixErr.delete(a[0]); if (/^out\d/.test(a[0])) aoutOk(+a[0].slice(3)); } KM.changed('audio'); }
    else if (t === 'stats') { const m = /fps=(\d+) ms=([\d.]+) mem=(\d+)/.exec(rest); if (m) { N.fps = +m[1]; N.ms = +m[2]; N.mem = +m[3]; } const u = /utex=(\d+)/.exec(rest); if (u) N.utex = +u[1]; const cm = /cams=(\S+)/.exec(rest); N.camStat = cm ? cm[1] : '-';
      // dekoder KLMCAM masih menghasilkan frame? (jumlah frame per id dari statistik mesin)
      if (cm) for (const part of cm[1].split(',')) { const [id, f] = part.split(':'); const k = kcams.get(id); if (k) { if (+f !== k.n) { k.last = Date.now(); if (k.host && k.n) k.ok = true; /* proses kamera: frame mengalir (kok mungkin sudah terkirim sebelum tampilan dimuat ulang) */ if (k.err && ++k.okRun >= 3) k.err = ''; } else k.okRun = 0; k.n = +f; } } } // frame terus mengalir → galat sesaat tidak membuat KLMCAM keluar dari native selamanya
    else if (t === 'probe') { const f = probeWait.shift(); if (f) f(rest.split(' ').map(Number)); }
    else if (t === 'click') clickFwd(rest.split(' '));
    else if (t === 'uready') { uready.add(rest); if (rest[0] === 'w') wready.add(rest); }
    else if (t === 'camok' || t === 'camerr') camEv(t, rest);
    else if (t === 'kok' || t === 'kerr') kEv(t, rest);
    else if (t === 'monok' || t === 'monerr' || t === 'monoff' || t === 'monis') monEv(t, rest);
    else if (t === 'rbis' || t === 'rberr' || t === 'rbsaved') rbEv(t, rest);
    else if (t === 'rris' || t === 'rrerr' || t === 'rrsaved') rrEv(t, rest);
    else if (t === 'ndiok' || t === 'ndierr' || t === 'ndist' || t === 'ndioff') ndiEv(t, rest);
    else if ((t === 'tdown' || t === 'tmove' || t === 'tup') && KM.tele) { const a = rest.split(' '); if (a[0] === 'pgm') { if (t === 'tup') KM.tele.up(); else KM.tele[t === 'tdown' ? 'down' : 'move'](+a[1], +a[2]); } } // Telestrator di monitor Program native
    else if (t === 'ostarted' || t === 'oerr' || t === 'ostopped') oEv(t, rest);
    else if (t === 'obr') { const a = rest.split(' '), x = outs.get(a[0]); if (x) { if (+a[1]) x.vk = +a[1]; const f = x.brWait; x.brWait = null; if (f) f(a[2] === '1'); } }
    else if (t === 'vend') { const a = rest.split(' '), m = media.get(a[0]); if (m) m.endPts = +a[1] || 0; }
    else if (t === 'vok' || t === 'srcok') {
      const a = rest.split(' '), m = media.get(a[0]);
      if (m) { m.ok = true; m.w = +a[1]; m.h = +a[2]; m.dur = +a[3] || 0; m.err = ''; if (m.onok) m.onok(); }
      // KLM Native: tampilan baru dipulihkan, mesin masih memutar file yang sama → video di KLM menyusul posisi mesin
      // (bukan mesin yang mundur ke awal) — Program tidak melompat
      if (t === 'vok' && m && a.length > 4 && +a[4] > 0.5 && KM.recoveredAt && Date.now() - KM.recoveredAt < 60000) {
        const inp = KM.getInput(m.owner), v = inp && inp.rt && inp.rt.el;
        if (v && v.tagName === 'VIDEO' && Math.abs((v.currentTime || 0) - +a[4]) > 1) { try { v.currentTime = Math.min(+a[4], (v.duration || +a[4] + 1) - 0.05); } catch (e) {} }
      }
    }
    else if (t === 'naok' || t === 'naerr') naEv(t, rest);
    else if (t === 'luterr') { console.warn('[nengine] LUT:', rest); KM.log && KM.log('mesin native LUT: ' + rest); }
    else if (t === 'uerr') { utcErr = rest.replace(/^\S+ /, '').slice(0, 80); KM.log && KM.log('mesin native UTC: ' + rest); }
    else if (t === 'exit' || t === 'restart') { if (t === 'exit') N.restarts = (N.restarts || 0) + 1; for (const x of outs.values()) { x.err = 'mesin native berhenti'; if (x.wait) x.wait.rej(new Error(x.err)); if (x.stopWait) x.stopWait(); else if (x.onEnd) x.onEnd(x); } outs.clear(); RB.state = false; rings.clear(); if (ndis.size) { ndis.clear(); if (KM.rec && KM.rec.ndiEngLost) KM.rec.ndiEngLost(); } if (KM.replay && KM.replay.native) KM.replay.nativeLost(); audStop(); if (mons.size) { mons.clear(); if (KM.engine.extSync) KM.engine.extSync(); } ready = false; N.downAt = performance.now(); N.pvw = N.pgm = false; N.state = t === 'exit' ? 'berhenti' : 'memulai ulang'; resetSent(); camLost(); KM.changed('nengine'); }
  }
  function resetSent() { wready.clear(); comps.clear(); mixCompSent.clear(); labels.clear(); ovlSent = ''; for (const [id, m] of media) { if (m.aud) pcmStop(m.owner, id); mFree(m); } media.clear(); avSent = null; srcSent.clear(); out = ''; transKey = ''; tbarSent = ''; ftbSent = ''; bsizeSent = ''; gridSent = ''; gridLabels.clear(); cards.clear(); stPlaying = -1; for (const st of sting) { st.src = ''; st.ok = false; } attrSent.clear(); uready.clear(); ulaySent = null; if (utcWant) { utcWant = false; if (el()) window.klm.send('nengine:utc', false); } for (const k in bus) Object.assign(bus[k], { want: false, shown: false, hideAt: -1, rect: '', id: null }); N.pvw = N.pgm = false; }
  // klik di jendela native diteruskan ke kanvas di bawahnya (pilih kotak grid, klik kanan menu monitor, dll.)
  const cardInp = (cid) => KM.state.inputs.find((i) => cidOf(i) === cid);
  // kartu baru tampil native → <video> thumbnail live di kartu itu dilepas (tidak perlu didekode dua kali)
  function UI_cardLive() { try { KM.ui && KM.ui.syncLiveThumbs && KM.ui.syncLiveThumbs(); } catch (e) {} }
  function clickFwd(a) {
    if (a[0].startsWith('c:')) { // klik di kartu native → diteruskan ke thumbnail kartu (Preview, Ctrl+klik Cut, dobel klik pengaturan, klik kanan menu)
      const inp = cardInp(a[0].slice(2)), th = inp && inp.rt.card && inp.rt.card._th; if (!th) return;
      const r = th.getBoundingClientRect(), o = { bubbles: true, cancelable: true, clientX: r.left + (+a[1]) * r.width, clientY: r.top + (+a[2]) * r.height, button: +a[3], ctrlKey: a[5] === '1', view: window };
      // koordinat dari jendela kartu (bagian terlihat saja) → hitung ulang relatif kartu penuh
      const c = cards.get(a[0].slice(2)); if (c && c.line) { const f = c.line.split(' '), d = window.devicePixelRatio || 1; o.clientX = (+f[7] + (+a[1]) * +f[9]) / d; o.clientY = (+f[8] + (+a[2]) * +f[10]) / d; }
      if (+a[3] === 2) { th.dispatchEvent(new MouseEvent('contextmenu', o)); return; }
      th.dispatchEvent(new MouseEvent('mousedown', o)); th.dispatchEvent(new MouseEvent('mouseup', o)); th.dispatchEvent(new MouseEvent('click', o));
      if (a[4] === '1') th.dispatchEvent(new MouseEvent('dblclick', o));
      return;
    }
    const cv = document.getElementById(a[0]); if (!cv) return;
    const r = cv.getBoundingClientRect(), x = r.left + (+a[1]) * r.width, y = r.top + (+a[2]) * r.height;
    const btn = +a[3], dbl = a[4] === '1', ctrl = a[5] === '1';
    const o = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: btn, ctrlKey: ctrl, view: window };
    if (btn === 2) { cv.dispatchEvent(new MouseEvent('contextmenu', o)); return; }
    cv.dispatchEvent(new MouseEvent('mousedown', o)); cv.dispatchEvent(new MouseEvent('mouseup', o)); cv.dispatchEvent(new MouseEvent('click', o));
    if (dbl) cv.dispatchEvent(new MouseEvent('dblclick', o));
  }

  // ---------- file video, gambar, daftar putar, GIF, SVG, sumber internet, stream masuk (Fase 5–6) ----------
  // dibuka di mesin native sejak awal (siap saat dipotong ke Program); audio sumber bisa ikut didekode native
  const MEDIA_TYPES = new Set(['image', 'video', 'urlvideo', 'list', 'stream']);
  const SYNC_TYPES = new Set([...MEDIA_TYPES, 'audiofile']); // + File Audio (Tahap 2): suara didekode mesin, tanpa gambar
  const media = new Map(); // id mesin → { kind, src, owner, ok, err, vt, aud }
  N.media = media;
  if (KM.settings.nativeAudio == null) KM.settings.nativeAudio = true;
  if (KM.settings.avOffset == null) KM.settings.avOffset = 0;
  const hashId = (pre, str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return pre + (h >>> 0).toString(36); };
  const localPath = (u) => { u = String(u || ''); if (!u.startsWith('/localfile?p=')) return ''; try { return decodeURIComponent(u.slice(13)); } catch (e) { return ''; } };
  const isHttp = (u) => /^https?:\/\//i.test(String(u || ''));
  const dlCache = new Map(); // url → path | false (gagal) | null (sedang)
  function download(url) {
    if (dlCache.has(url)) return dlCache.get(url);
    dlCache.set(url, null);
    window.klm.invoke('nengine:download', url).then((p) => dlCache.set(url, p || false)).catch(() => dlCache.set(url, false));
    return null;
  }
  // gambar → { kind:'image', src:path } | { kind:'raster', el } (SVG / gambar internet yang tak bisa diunduh) | null
  function imageEntry(url, el) {
    const lp = localPath(url);
    const svg = /\.svg(?:[?#]|$)/i.test(lp || url);
    if (lp && !svg) return { kind: 'image', src: lp };
    if (isHttp(url) && !svg) { const p = download(url); if (p) return { kind: 'image', src: p }; if (p === null) return null; }
    if ((lp || isHttp(url) || /^(data|blob):/i.test(url)) && el && el.complete && el.naturalWidth) return { kind: 'raster', src: url, el };
    return null;
  }
  function videoEntry(url) { const lp = localPath(url); if (lp) return { kind: 'video', src: lp }; if (isHttp(url)) return { kind: 'video', src: url }; return null; }
  // input → daftar entri yang diinginkan; entri pertama = yang tampil sekarang
  function entriesOf(inp) {
    const o = inp.opts || {}, rt = inp.rt;
    if (inp.type === 'image') { const e = imageEntry(o.url, rt.el); return e ? [Object.assign(e, { id: nid(inp) })] : []; }
    if (inp.type === 'video' || inp.type === 'urlvideo') { const e = videoEntry(o.url); return e ? [Object.assign(e, { id: nid(inp), vEl: rt.el, aud: true })] : []; }
    if (inp.type === 'audiofile') { const e = videoEntry(o.url); return e ? [{ id: nid(inp), kind: 'audio', src: e.src, vEl: rt.el, aud: true }] : []; }
    if (inp.type === 'stream') { if (rt.status !== 'live') return []; return [{ id: nid(inp), kind: 'live', src: location.origin + '/hub/in/data/' + inp.id, aud: true }]; }
    if (inp.type === 'list') { // item sekarang + item berikutnya (disiapkan lebih dulu agar pergantian mulus)
      const items = o.items || []; if (!items.length || rt.idx < 0) return [];
      const out = [];
      for (const k of [0, 1]) {
        const it = items[(rt.idx + k) % items.length]; if (!it) continue;
        const e = it.kind === 'image' ? imageEntry(it.url, k === 0 ? rt.img : null) : videoEntry(it.url);
        if (!e) { if (k === 0) return []; continue; }
        e.id = hashId('l', inp.id + '|' + it.url);
        if (k === 0 && it.kind !== 'image') { e.vEl = rt.v; e.aud = true; }
        if (!out.some((x) => x.id === e.id)) out.push(e);
      }
      return out;
    }
    return [];
  }
  function addCompSrcs(inp, need, depth) {
    if (depth > 3) return;
    const list = [inp].concat((inp.layers || []).filter((l) => l && l.on && l.inputId).map((l) => KM.getInput(l.inputId)).filter(Boolean));
    for (const i of list) {
      if (i !== inp && hasLayers(i)) { addCompSrcs(i, need, depth + 1); continue; }
      if (i.type === 'virtualset') continue;
      const sp = rawSpec(i, true); if (!sp || sp === 'cam' || sp === 'media') continue;
      const k = rawEid(i); need.set(k, sp);
      if (srcSent.get(k) !== sp) { srcSent.set(k, sp); cmd('src ' + k + ' ' + sp); }
    }
  }
  const hwnds = new Map(); // winId browser → hwnd
  function extraEntries(inp) { // Web Browser, jendela, Title, latar/depan Virtual Set
    const o = inp.opts || {}, rt = inp.rt;
    if (inp.type === 'browser') {
      if (!rt.winId || rt.osr) return [];
      if (!hwnds.has(rt.winId)) { hwnds.set(rt.winId, null); window.klm.invoke('browser:hwnd', rt.winId).then((h) => hwnds.set(rt.winId, h || false)).catch(() => hwnds.set(rt.winId, false)); }
      const h = hwnds.get(rt.winId); return h ? [{ id: nid(inp), kind: 'window', src: String(h) }] : [];
    }
    if (inp.type === 'screen') { const m = /^window:(\d+)/.exec(o.sourceId || ''); return m ? [{ id: nid(inp), kind: 'window', src: m[1] }] : []; }
    if (inp.type === 'title' || inp.type === 'draw' || inp.type === 'pdf') return rt.canvas ? [{ id: nid(inp), kind: 'live-raster', el: rt.canvas, inp }] : []; // kanvas KLM (transparan) → gambar mesin bila berubah
    if (inp.type === 'virtualset') {
      const out = [];
      if (o.bgKind === 'image' && o.bgUrl) { const e = imageEntry(o.bgUrl, rt.bgImg); if (e) out.push(Object.assign(e, { id: hashId('b', inp.id + '|' + o.bgUrl) })); }
      else if (o.bgKind === 'video' && o.bgUrl) { const e = videoEntry(o.bgUrl); if (e) out.push(Object.assign(e, { id: hashId('b', inp.id + '|' + o.bgUrl), vEl: rt.bgVid })); }
      else if (o.bgKind !== 'none' && rt.canvas) out.push({ id: vsBgId(inp), kind: 'raster', src: 'vs|' + vsSig(o), el: rt.canvas });
      if (o.fgUrl) { const e = imageEntry(o.fgUrl, rt.fg); if (e) out.push(Object.assign(e, { id: hashId('f', inp.id + '|' + o.fgUrl) })); }
      return out;
    }
    return [];
  }
  // Title Cepat: kanvas dirender ulang saat berubah (deteksi lewat miniatur) → dikirim lagi, maks ±20×/detik
  const thumbC = document.createElement('canvas'); thumbC.width = 32; thumbC.height = 18;
  function canvasSig(el) { try { const g = thumbC.getContext('2d', { willReadFrequently: true }); g.clearRect(0, 0, 32, 18); g.drawImage(el, 0, 0, 32, 18); const d = g.getImageData(0, 0, 32, 18).data; let h = 2166136261; for (let i = 0; i < d.length; i += 3) { h ^= d[i]; h = Math.imul(h, 16777619); } return h >>> 0; } catch (e) { return 0; } }
  const curId = new Map(); // inp.id → id mesin yang sedang tampil
  function mediaIdOf(inp) { return curId.get(inp.id) || ''; }
  function rasterize(id, el) { // SVG / gambar internet: dirender KLM sesuai resolusi output, dikirim sekali
    try {
      const W = KM.settings.width, H = KM.settings.height, nw = el.naturalWidth || el.width, nh = el.naturalHeight || el.height; // <img> atau <canvas>
      const k = Math.min(W / nw, H / nh, 4096 / Math.max(nw, nh)), w = Math.max(1, Math.round(nw * k)), h = Math.max(1, Math.round(nh * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(el, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h);
      window.klm.send('nengine:raster', id, w, h, d.data.buffer);
      return true;
    } catch (e) { return false; } // kanvas "tercemar" (gambar internet tanpa CORS) → tetap jalur biasa
  }
  function rawRaster(id, el) { // kanvas apa adanya (ukuran asli) → mesin native
    try { const g = el.getContext('2d', { willReadFrequently: true }); const d = g.getImageData(0, 0, el.width, el.height); window.klm.send('nengine:raster', id, el.width, el.height, d.data.buffer); return true; } catch (e) { return false; }
  }
  const audioWanted = () => KM.settings.nativeAudio !== false;
  function mediaSync() {
    const want = new Map(), now = performance.now();
    curId.clear();
    for (const inp of KM.state.inputs) {
      if (SYNC_TYPES.has(inp.type)) {
        const es = entriesOf(inp);
        if (es.length) curId.set(inp.id, es[0].id);
        for (const e of es) { e.owner = inp.id; e.cur = e === es[0]; want.set(e.id, e); }
      } else for (const e of extraEntries(inp)) { e.owner = inp.id; e.cur = false; want.set(e.id, e); }
      for (const e of segEntries(inp)) { e.owner = inp.id; e.cur = false; want.set(e.id, e); }
    }
    for (const [id, m] of media) if (m.keep) want.set(id, { id, kind: 'raster', src: m.sig, keep: true });
    if (mons.size && [...mons.values()].some((m) => m.src === 'MV')) want.set('mvclk', { id: 'mvclk', kind: 'live-raster', el: mvClock(), inp: null, owner: '', cur: false }); // jam MultiView
    for (const [id, e] of want) {
      if (e.keep) continue; // label kotak: dikirim sekali, dikelola labelImg
      let m = media.get(id); const sig = e.kind + '|' + e.src;
      if (!m || m.sig !== sig) {
        if (m) { mFree(m); cmd('del ' + id); }
        m = { sig, kind: e.kind, owner: e.owner, ok: false, err: '', vt: null, aud: false, failed: false };
        media.set(id, m);
        if (e.kind === 'raster') { if (!rasterize(id, e.el)) { m.err = 'gambar internet tanpa izin CORS'; m.failed = true; } }
        else if (e.kind === 'live-raster') { m.liveAt = 0; m.liveSig = -1; }
        else if (e.kind === 'window') cmd('src ' + id + ' window ' + e.src);
        else cmd('src ' + id + ' ' + e.kind + ' ' + hexStr(e.src));
      }
      m.owner = e.owner;
      if (e.kind === 'live-raster' && e.el && e.el.width) { // Title: render & kirim ulang bila isinya berubah
        try { const t = KM.inputTypes[e.inp.type]; if (t.tick) t.tick(e.inp, KM.now()); } catch (x) {}
        if (now - (m.liveAt || 0) > 50) { const sg = canvasSig(e.el); if (sg !== m.liveSig || now - m.liveAt > 3000) { m.liveSig = sg; m.liveAt = now; rawRaster(id, e.el); } }
      }
      // audio sumber native: hanya entri yang sedang tampil, berhenti saat jeda
      const aOn = !!(e.aud && e.cur && audioWanted() && !m.noAudio);
      if (aOn !== m.aud) { m.aud = aOn; cmd('naud ' + id + ' ' + (aOn ? 1 : 0)); if (!aOn) pcmStop(e.owner, id); }
      // ekspor frame ke tampilan: input di Preview / Program selalu siap (monitor native bisa tertutup menu kapan saja → kanvas
      // KLM langsung menggambar tanpa kedip "Memuat video…"); lainnya hanya selama diminta. Frame terakhir TIDAK dilepas saat
      // ekspor berhenti — dulu dilepas sehingga tampilan sempat kosong/teks setiap kali ekspor menyala lagi (kedip)
      if (e.cur && m.ok && ready && (e.owner === KM.state.previewId || e.owner === KM.state.programId)) { m.wantAt = now; if (!m.exp) { m.exp = true; cmd('camexp ' + id + ' 1'); } }
      if (m.exp && now - (m.wantAt || 0) > 4000) { m.exp = false; cmd('camexp ' + id + ' 0'); }
      if (e.cur && e.kind === 'live' && m.ok) { const si = KM.getInput(e.owner); if (si && !si.rt.ready) { si.rt.ready = true; KM.changed('input'); } }
      if (e.vEl && e.vEl.isNMedia && e.cur) e.vEl._engSync(m); // pemutar maya: durasi / ukuran / galat dari mesin
      if (e.vEl) { // posisi putar elemen video KLM → mesin native
        const v = e.vEl; if (!v || v.readyState < 1) continue;
        const t = v.currentTime || 0, play = !v.paused && !v.ended, rate = v.playbackRate || 1, o = m.vt;
        const pred = o ? (o.play ? o.t + (now - o.at) / 1000 * o.rate : o.t) : -1;
        if (!o || o.play !== play || o.rate !== rate || Math.abs(pred - t) > 0.25 || now - o.at > 1000) {
          m.vt = { t, play, rate, at: now }; cmd('vt ' + id + ' ' + t.toFixed(3) + ' ' + (play ? 1 : 0) + ' ' + rate.toFixed(3) + ' ' + (v.loop ? 1 : 0)); // loop: mesin mengulang sendiri bila tampilan macet
        }
      }
    }
    for (const id of [...media.keys()]) if (!want.has(id) && !(media.get(id) || {}).keep) { const m = media.get(id); media.delete(id); mFree(m); cmd('del ' + id); if (m && m.aud) pcmStop(m.owner, id); }
    // geser A/V output: + → audio ditunda (DelayNode bus, berlaku semua output); − → video ditunda (khusus output native)
    const off = Math.round(+KM.settings.avOffset || 0);
    if (off !== avSent) { avSent = off; cmd('avoff ' + Math.min(0, off)); if (KM.audio && KM.audio.setOutDelay) KM.audio.setOutDelay(Math.max(0, off)); }
  }
  let avSent = null;
  // ---- PCM audio sumber native → strip mixer KLM (fader, EQ, mute, meter tetap berlaku)
  const pcmOwner = (id) => { if (id[0] === 'H' && KM.link && KM.link.hostAudId) { const i = KM.state.inputs.find((x) => x.rt.host && KM.link.hostAudId(x) === id); return i ? [i.id] : []; } const m = media.get(id); if (m) return [m.owner]; const c = cams.get(id); return c ? [...c.users] : []; };
  function pcmStop(owner, id) {
    const inp = KM.getInput(owner); if (!inp || !inp.rt.nAudio || (id && inp.rt.nAudioId && inp.rt.nAudioId !== id)) return;
    inp.rt.nAudio = false; inp.rt.nAudioId = null;
    if (inp.rt.pcmNode) { try { inp.rt.pcmNode.port.close(); inp.rt.pcmNode.disconnect(); } catch (e) {} inp.rt.pcmNode = null; inp.rt.pcmWait = false; }
    if (KM.audio) KM.audio.attach(inp, true); // kembali ke suara elemen / stream biasa
  }
  // suara input media sedang / akan dikerjakan mesin native (dipakai audio.js: elemen video dibisukan, tidak ditangkap AudioContext)
  N.mediaAudOn = (inp) => { if (!el() || !running || !ready || !audioWanted()) return false; const id = curId.get(inp.id), m = id && media.get(id); return !!(m && m.aud && !m.noAudio); };
  // mesin sedang menyala / menyala ulang (≤25 dtk): suara media AKAN dari mesin → elemen jangan ditangkap AudioContext dulu
  // (elemen yang sudah ditangkap tidak bisa dilepas lagi dan ikut beku bila AudioContext tertahan)
  N.mediaAudSoon = (inp) => !!(inp && el() && running && !ready && audioWanted() && SYNC_TYPES.has(inp.type) && performance.now() - (N.downAt || 0) < 25000);
  // ---- Tahap 2: file video / URL / daftar putar / aliran masuk hanya didekode mesin (lihat nmedia.js) ----
  const engUp = () => el() && running && (ready || performance.now() - (N.downAt || 0) < 25000);
  /** pemutar maya boleh memakai mesin untuk alamat ini? (file lokal / http; mesin siap atau sedang menyala ulang) */
  N.engVideo = (src) => !!(engUp() && videoEntry(src));
  /** aliran masuk (RTMP/SRT/RTSP/NDI) cukup dibuka mesin? (galat mesin → peramban membuka lewat MSE) */
  N.engStream = (inp) => { if (!engUp()) return false; const m = media.get(nid(inp)); return !(m && m.err && !m.ok); };
  /** Tahap 2: layar penuh / jendela cukup ditangkap mesin (DXGI / WGC) — peramban tidak ikut menangkap */
  if (window.klm && window.klm.send) setInterval(() => { try { window.klm.send('nengine:hb'); } catch (e) {} }, 1500); // detak jantung tampilan (Tahap 3)
  N.specOf = (inp) => { try { return spec(inp); } catch (e) { return null; } }; // diagnosa / uji
  N.engScreen = (inp) => {
    const o = inp.opts || {}; if (!engUp() || o.sysAudio || !/^(screen|window):/.test(o.sourceId || '')) return false;
    if (/^screen:/.test(o.sourceId) && scr.get(o.sourceId) === false) return false; // layar tidak dikenali mesin
    const m = /^window:/.test(o.sourceId) && media.get(nid(inp)); if (m && m.err && !m.ok) return false; // jendela ditolak WGC
    return true;
  };
  /** suara PC (klm-procaudio) input ini langsung ke mixer mesin? */
  N.engPcAudio = (inp) => !!(N.mixOn() && inp.opts && inp.opts.pcAudio && /^[a-f0-9]{8,32}$/.test(inp.opts.audioToken || ''));
  /** frame terakhir media ini dari mesin (tekstur bersama) untuk digambar tampilan — ekspor dinyalakan selama diminta */
  N.mediaFrame = (inp) => {
    const id = curId.get(inp.id), m = id && media.get(id); if (!m) return null;
    m.wantAt = performance.now();
    if (!m.exp && ready) { m.exp = true; cmd('camexp ' + id + ' 1'); }
    const f = m.cur && m.cur.vf; return f ? { src: f, w: f.displayWidth, h: f.displayHeight } : null;
  };
  function mFree(m) { if (m && m.cur) { try { m.cur.vf.close(); } catch (e) {} try { m.cur.imp.release(); } catch (e) {} m.cur = null; } }
  N.mediaIds = () => [...media].map(([id, m]) => id + ':' + m.owner + ':' + (m.aud ? 'aud' : '-')); // diagnosa
  N.pcmIn = function (d) {
    if (!d || !d.pcm) return;
    if (d.id === '_nat') { if (KM.audio && KM.audio.natFeed) KM.audio.natFeed(d.pcm); return; } // mix-minus: jumlah sumber mesin
    for (const uid of pcmOwner(d.id)) {
      const inp = KM.getInput(uid); if (!inp || !KM.pcmFeed) continue;
      if (!inp.rt.nAudio || inp.rt.nAudioId !== d.id || inp.rt.nAudioRate !== d.rate) {
        if (inp.rt.pcmNode) { try { inp.rt.pcmNode.port.close(); inp.rt.pcmNode.disconnect(); } catch (e) {} inp.rt.pcmNode = null; inp.rt.pcmWait = false; }
        inp.rt.nAudio = true; inp.rt.nAudioId = d.id; inp.rt.nAudioRate = d.rate;
      }
      KM.pcmFeed(inp, d.pcm, d.rate);
    }
  };
  function naEv(t, rest) {
    const a = rest.split(' '), m = media.get(a[0]);
    if (ains.has(a[0])) { const x = ains.get(a[0]); x.ok = t === 'naok'; x.err = t === 'naerr' ? rest.slice(a[0].length + 1) : ''; KM.changed('audio'); }
    if (t === 'naerr') { if (m) { m.noAudio = true; m.aud = false; } const c = cams.get(a[0]); if (c && c.audWait) { c.audWait.rej(new Error(rest.slice(a[0].length + 1))); c.audWait = null; } }
    else if (t === 'naok') { const c = cams.get(a[0]); if (c && c.audWait) { c.audWait.res(); c.audWait = null; } }
  }
  // audio kamera native (capture card HDMI / mic perangkat) lewat Media Foundation
  N.camAudio = function (inp, label) {
    const c = inp.rt.ncam && cams.get(inp.rt.ncam); if (!c) return Promise.reject(new Error('kamera native belum dibuka'));
    cmd('camaud ' + c.id + ' ' + hexStr(label)); c.audOn = true;
    return new Promise((res, rej) => { const t = setTimeout(() => { c.audWait = null; rej(new Error('tidak ada jawaban')); }, 5000); c.audWait = { res: () => { clearTimeout(t); res(); }, rej: (e) => { clearTimeout(t); rej(e); } }; });
  };
  N.audioWanted = audioWanted;

  // ---------- KLM Native M2: mixer audio native ----------
  // Sumber audio yang ditangkap/didekode mesin (suara file video & aliran, capture card, mic) dicampur DI MESIN; panel audio
  // KLM hanya mengirim pengaturan (aset/abus/aout) dan membaca meter (alvl). Input ber-efek/VST/reverb tetap diproses di
  // KLM ("remote"), dan bus KLM (M/A/B) dikirim ke mesin sebagai sumber _klmM/_klmA/_klmB. Tampilan macet/crash: suara
  // sumber mesin tetap mengalir ke rekam/live/monitor.
  if (KM.settings.nativeMix == null) KM.settings.nativeMix = true;
  const lvl = N.lvl = new Map(); // id sumber / '#bus' → [puncak L, puncak R] linear
  const mixErr = N.mixErr = new Map();
  const ains = N.ains = new Map(); // id sumber mic native → { label, ok, err, owner }
  let mixSent = false, mixAt = 0, mixBus = 0;
  const aSent = new Map(); // id → string aset terakhir
  // rak efek Master (EQ/kompresor/VST di KLM) aktif → Master tetap dicampur KLM seperti dulu (mesin menerima hasil akhirnya)
  // rak efek Master berisi efek bawaan → dijalankan mesin; hanya plugin .js / VST di Master yang membuat campuran kembali ke tampilan
  N.masterFxNative = () => !(KM.settings.masterFx || []).some((x) => x.on !== false) || !!(KM.afx && KM.afx.nativeOk && KM.afx.nativeOk(KM.settings.masterFx));
  N.mixOn = () => el() && running && ready && KM.settings.nativeMix !== false && KM.settings.nativeAudio !== false && N.masterFxNative();
  function mixLvl(rest) {
    mixAt = performance.now();
    const [srcs, buses] = rest.split('|');
    const put = (k, v) => { const a = v.split(','); lvl.set(k, [Math.pow(10, (+a[0] || -600) / 200), Math.pow(10, (+a[1] || -600) / 200)]); };
    for (const p of (srcs || '').trim().split(' ')) { const i = p.indexOf('='); if (i > 0) put(p.slice(0, i), p.slice(i + 1)); }
    for (const p of (buses || '').trim().split(' ')) { const i = p.indexOf('='); if (i > 0) put('#' + p.slice(0, i), p.slice(i + 1)); }
  }
  N.lvlFresh = () => performance.now() - mixAt < 500;
  /** id sumber audio mesin untuk input ini (bila suaranya memang dari mesin), atau '' */
  N.audioIdOf = function (inp) {
    if (!N.mixOn() || !inp) return '';
    if (SYNC_TYPES.has(inp.type)) { const id = curId.get(inp.id), m = id && media.get(id); return m && m.aud && !m.noAudio ? id : ''; }
    if (inp.type === 'screen' && N.engPcAudio(inp) && inp.rt.pcEng) return 'P' + inp.opts.audioToken.slice(0, 16);
    if (inp.type === 'camera') { const c = inp.rt.ncam && cams.get(inp.rt.ncam); return c && c.audOn ? c.id : ''; }
    if (inp.type === 'audio') { const id = 'A' + nid(inp).slice(1), x = ains.get(id); return x && x.ok ? id : ''; }
    if ((inp.type === 'klmcam' || inp.type === 'call') && inp.rt.host && inp.rt.nAudio && KM.link) return KM.link.hostAudId(inp); // N6: suara HP sudah dikirim proses kamera ke mesin
    return '';
  };
  /** rak efek di mesin: id sumber atau '_master' */
  N.afx = function (id, spec) { const k = 'fx:' + id; if (!N.mixOn() || aSent.get(k) === spec) return; aSent.set(k, spec); cmd('afx ' + id + ' ' + (spec === '-' ? '-' : KM.afx.hex(spec))); };
  N.cmdRaw = (l) => { if (running && ready) cmd(l); };
  N.fxGr = new Map();
  N.aset = function (id, kv) { if (!N.mixOn() || aSent.get(id) === kv) return; aSent.set(id, kv); cmd('aset ' + id + ' ' + kv); };
  N.abus = function (n, kv) { const k = '#' + n; if (!N.mixOn() || aSent.get(k) === kv) return; aSent.set(k, kv); cmd('abus ' + n + ' ' + kv); };
  N.aout = function (n, label) { const k = 'o' + n, v = label ? hexStr(label) : '-'; if (!N.mixOn() || aSent.get(k) === v) return; aSent.set(k, v); aoutSt.set(n, { label: label || '', ok: false, err: '' }); cmd('aout ' + n + ' ' + v); };
  // keluaran perangkat mesin (8 = monitor, 1/2 = bus A/B): galat (headphone USB dicabut, perangkat belum ada) → dicoba lagi tiap 5 dtk;
  // peringatan hanya sekali per perangkat supaya tidak berulang-ulang
  const aoutSt = N.aoutSt = new Map(), aoutWarned = new Set();
  function aoutErr(n, msg) {
    const x = aoutSt.get(n); if (!x) return; x.ok = false; x.err = msg;
    const key = n + ':' + x.label; if (!aoutWarned.has(key)) { aoutWarned.add(key); KM.toast((n === 8 ? 'Monitor audio' : 'Output bus ' + 'MAB'[n]) + ' (mesin): ' + msg + ' — dicoba lagi otomatis', 'warn', 6000); try { KM.health && KM.health.note && KM.health.note('Keluaran audio mesin ' + (n === 8 ? 'monitor' : 'bus ' + 'MAB'[n]) + ': ' + msg); } catch (e) {} }
    clearTimeout(x.retry); x.retry = setTimeout(() => { if (aoutSt.get(n) === x && aSent.get('o' + n) && aSent.get('o' + n) !== '-') { const v = aSent.get('o' + n); if (N.mixOn()) cmd('aout ' + n + ' ' + v); } }, 5000);
  }
  function aoutOk(n) { const x = aoutSt.get(n); if (x) { x.ok = true; x.err = ''; aoutWarned.delete(n + ':' + x.label); } }
  N.aoutOk = (n) => { const x = aoutSt.get(n); return !!(x && x.ok); };
  // loudness Master dari mesin (meter LUFS & true peak panel audio) — dipakai selama mixer native aktif
  function loudEv(rest) {
    const a = rest.split(' ').map(Number), v = (x) => (x <= -990 ? -Infinity : x / 10);
    const d = { m: v(a[0]), s: v(a[1]), i: v(a[2]), tp: v(a[3]), tpMax: v(a[4]), dur: (a[5] || 0) / 10, gr: (a[6] || 0) / 10 };
    N.loudAt = performance.now();
    const LD = KM.loud; if (!LD || !N.mixOn()) return;
    Object.assign(LD, d); LD.src = 'mesin'; LD.ok = true; LD.hist.push(d.s); if (LD.hist.length > 600) LD.hist.shift();
  }
  N.loudFresh = () => performance.now() - (N.loudAt || 0) < 1000;
  N.loudReset = () => { if (running && ready) cmd('aloudreset'); };
  let ammSent = false;
  /** jumlah sumber mesin → KLM (sumber "_nat") untuk mix-minus tamu KLM Call */
  N.amm = function (on) { on = !!on && N.mixOn(); if (on === ammSent) return; ammSent = on; cmd('amm ' + (on ? 1 : 0)); };
  /** sumber mesin ini suaranya juga ada di KLM (mic yang KLM buka sendiri, HP di proses kamera) — tidak ikut "_nat" */
  let mm2 = new Set();
  /** mix-minus per tamu Call (proses kamera) dari mesin */
  N.amm2 = function (ids) { if (!N.mixOn()) return; for (const id of ids) if (!mm2.has(id)) cmd('amm2 ' + id + ' 1'); for (const id of mm2) if (!ids.has(id)) cmd('amm2 ' + id + ' 0'); mm2 = new Set(ids); };
  N.klmHasAud = (id) => !!id && (ains.has(id) || id[0] === 'H');
  /** mic / audio device ditangkap mesin (label perangkat Chromium) */
  N.ainSync = function (inp, label) {
    const id = 'A' + nid(inp).slice(1), x = ains.get(id);
    if (!N.mixOn() || !label) { if (x) { ains.delete(id); cmd('ain ' + id + ' -'); } return; }
    if (x && x.label === label) return;
    ains.set(id, { label, ok: false, err: '', owner: inp.id }); cmd('ain ' + id + ' ' + hexStr(label));
  };
  // penyadap bus khusus KLM → mesin (_klmM / _klmA / _klmB): SATU AudioWorklet di grafik audio KLM sendiri (tanpa
  // AudioContext / MediaStream tambahan), dikirim per 1024 frame (±21 ms, ±47 pesan/dtk); bus yang diam tidak dikirim.
  const KXW = `class P extends AudioWorkletProcessor {
    constructor() { super(); this.n = 0; this.b = [0, 1, 2, 3].map(() => new Int16Array(2048)); this.z = [true, true, true, true]; }
    process(inp) {
      for (let k = 0; k < 4; k++) { const c = inp[k], o = this.b[k]; const l = c && c[0], r = c && (c[1] || c[0]);
        for (let i = 0; i < 128; i++) { const a = l ? Math.max(-1, Math.min(1, l[i])) * 32767 | 0 : 0, b = r ? Math.max(-1, Math.min(1, r[i])) * 32767 | 0 : 0;
          o[(this.n + i) * 2] = a; o[(this.n + i) * 2 + 1] = b; if (a || b) this.z[k] = false; } }
      this.n += 128;
      if (this.n >= 1024) { this.port.postMessage({ b: this.b.map((x, k) => (this.z[k] ? null : x.buffer)) }, this.b.filter((x, k) => !this.z[k]).map((x) => x.buffer));
        this.b = this.b.map((x, k) => (this.z[k] ? x : new Int16Array(2048))); this.z = [true, true, true, true]; this.n = 0; }
      return true; } } registerProcessor('klm-kx', P);`;
  let kx = null;
  async function tapStart() {
    if (kx) return;
    const A = KM.audio; if (!A || !A.ctx || !A.kx) return;
    const t = kx = { node: null };
    try {
      // modul dimuat SEKALI per AudioContext (memuat ulang = registerProcessor ganda → galat "Uncaught" di konsol)
      if (A.ctx._klmKx !== true) { if (!A.ctx._klmKxP) A.ctx._klmKxP = A.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([KXW], { type: 'text/javascript' }))); await A.ctx._klmKxP; A.ctx._klmKx = true; }
      if (kx !== t) return;
      t.node = new AudioWorkletNode(A.ctx, 'klm-kx', { numberOfInputs: 4, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      ['M', 'A', 'B', 'S'].forEach((b, k) => A.kx[b].g.connect(t.node, 0, k));
      const z = A.ctx.createGain(); z.gain.value = 0; t.node.connect(z); z.connect(A.ctx.destination); t.z = z; // tetap "ditarik" grafik audio
      t.node.port.onmessage = (e) => { if (!N.mixOn()) return; e.data.b.forEach((buf, k) => { if (buf) window.klm.send('nengine:apcm', '_klm' + 'MABS'[k], buf); }); };
    } catch (e) { console.warn('[nengine] penyadap bus KLM', e); if (kx === t) kx = null; }
  }
  function tapStop() { const t = kx; kx = null; if (!t || !t.node) return; try { t.node.port.onmessage = null; t.node.disconnect(); t.z.disconnect(); for (const b of ['M', 'A', 'B', 'S']) KM.audio.kx[b].g.disconnect(t.node); } catch (e) {} }
  /** dipanggil tiap ±40 ms dari audio.js */
  N.mixTick = function () {
    const on = N.mixOn();
    const main = [...outs.values()].find((x) => !x.iso), ob = Math.max(0, 'MAB'.indexOf((main && main.bus) || 'M')); // bus yang direkam/di-live-kan output native
    if (on && mixSent && ob !== mixBus) { mixBus = ob; cmd('amix 1 ' + ob); }
    if (on && !mixSent) {
      mixSent = true; aSent.clear(); mixBus = ob; cmd('amix 1 ' + ob); audStop(); // Master/bus dari mixer mesin → penyadap Master lama tidak perlu
      cmd('aset _klmM g=0,s=1'); cmd('aset _klmA g=0,s=2'); cmd('aset _klmB g=0,s=4'); cmd('aset _klmS g=0,s=0'); // _klmS: solo sumber khusus KLM → monitor mesin
      tapStart();
    } else if (!on && mixSent) {
      mixSent = false; tapStop();
      if (running && ready) {
        cmd('amix 0'); if (outs.size) audStart(); // kembali ke Master KLM (mis. rak efek Master dinyalakan)
        for (const n of [8, 1, 2, 3, 4, 5, 6, 7]) { const v = aSent.get('o' + n); if (v && v !== '-') cmd('aout ' + n + ' -'); } // monitor & bus kembali ke tampilan KLM
        if (ammSent) { ammSent = false; cmd('amm 0'); }
      }
      aoutSt.clear(); ammSent = false;
      for (const id of ains.keys()) cmd('ain ' + id + ' -'); ains.clear(); aSent.clear();
    }
    if (on) micSync();
    return on;
  };
  // mic / audio device: ikut ditangkap mesin (WASAPI berbagi — KLM tetap membuka mic untuk meter & monitor)
  let devs = null, devAt = 0;
  function micSync() {
    const now = performance.now();
    if (!devs || now - devAt > 15000) { devAt = now; navigator.mediaDevices.enumerateDevices().then((d) => { devs = d.filter((x) => x.kind === 'audioinput'); }).catch(() => {}); }
    if (!devs) return;
    const seen = new Set();
    for (const inp of KM.state.inputs) {
      if (inp.type !== 'audio' || KM.settings.nativeMic === false || inp.opts.processing || !inp.rt.stream) continue; // peredam gema/derau hanya ada di jalur KLM
      const did = inp.opts.deviceId || 'default', d = devs.find((x) => x.deviceId === did);
      let label = (d && d.label) || ''; if (did === 'default') label = label.replace(/^[^-]{2,24} - /, '');
      if (!label) continue;
      seen.add(inp.id); N.ainSync(inp, label);
    }
    for (const [id, x] of ains) if (!seen.has(x.owner)) { ains.delete(id); cmd('ain ' + id + ' -'); }
  }
  N.mixReset = () => { mixSent = false; ammSent = false; mm2 = new Set(); aSent.clear(); if (KM.afx && KM.afx.irReset) KM.afx.irReset(); if (KM.vst && KM.vst.nativeReset) KM.vst.nativeReset(); aoutSt.clear(); for (const x of ains.values()) x.label = ''; };

  // ---------- output native (Fase 4b): rekam & streaming dikodekan mesin native dari Program native ----------
  const outs = new Map(); // oid → { kind, enc, hw, wait, stopWait, err, frames }
  N.outs = outs;
  let oSeq = 0, warnedWhy = '';
  // Rekam / live / SRT / NDI SELALU lewat mesin native selama mesin siap. Dulu satu input yang belum didukung (mis. KLMCAM yang HP-nya
  // belum tersambung, file yang masih dimuat) membuat SELURUH siaran jatuh ke jalur tampilan (MediaRecorder): bitrate tidak patuh,
  // kecepatan < 1× (YouTube buffering) dan siaran ikut berhenti saat tampilan dimuat ulang. Sekarang hal itu hanya peringatan (outWarn).
  N.outWhy = function () {
    if (!el() || !running || !ready) return 'mesin native mati';
    return '';
  };
  N.outWarn = function () {
    if (!el() || !running || !ready) return '';
    const base = pgmBaseWhy(); if (base) return base;
    for (const i of usedInputs()) { // hanya yang sedang tayang / di Preview / overlay
      const t = KM.inputTypes[i.type]; if (!t || t.noVideo) continue;
      if (KM.utc && ((KM.utc.input && KM.utc.input() === i) || (KM.utc.score && KM.utc.score.input && KM.utc.score.input() === i)) && i.id !== KM.state.programId) continue; // grafis UTC → lapisan DSK
      if (!spec(i)) return 'input "' + i.title + '" (' + label(i) + ') belum didukung mesin native';
    }
    const U = KM.utc, ids = U && U.dskIds ? U.dskIds() : [];
    const uw = utcWhy(ids); if (uw && uw !== 'menunggu grafis UTC') return uw;
    return '';
  };
  N.outStart = function (kind, o) {
    // id unik per pemuatan tampilan: output lama (rekam/streaming yang tetap berjalan saat tampilan dimuat ulang) tidak bertabrakan
    const id = 'o' + (++oSeq) + 't' + (Date.now() % 46656).toString(36);
    const st = KM.settings, W = o.w || st.width, H = o.h || st.height, F = st.fps; // o.w/o.h: output berukuran lain (mis. SRT 720p) — mesin menskalakan dari Program
    const hx = o.path ? hexStr(o.path) : '-';
    const x = { id, kind, err: '', frames: 0, bus: o.bus || 'M', vk: Math.round(o.vk || 6000), iso: o.src || '', isoInp: o.inputId || '' };
    outs.set(id, x);
    cmd(['ostart', id, kind, W, H, F, Math.round(o.vk || 6000), Math.round(o.ak || 160), o.cbr ? 1 : 0, hx].concat(o.src ? [o.src] : []).join(' '));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { outs.delete(id); rej(new Error('mesin native tidak menjawab')); }, 10000);
      x.wait = { res: () => { clearTimeout(t); audStart(); res(x); }, rej: (e) => { clearTimeout(t); outs.delete(id); rej(e); } };
    });
  };
  /** ambil alih output yang masih berjalan di mesin (tampilan baru dimuat ulang) → objek output seperti hasil outStart */
  /** id sumber mesin untuk rekam ISO / MultiCorder input ini ('' = belum bisa native) */
  N.isoSrc = (inp) => (el() && running && ready && inp && spec(inp) ? eidOf(inp) : '');
  N.adoptOut = function (o, opt) {
    const x = { id: o.id, kind: o.kind === 'ts' ? 'ts' : o.kind === 'iso' ? 'iso' : 'file', iso: o.kind === 'iso' ? (o.src || '?') : '', err: '', frames: 0, bus: (opt && opt.bus) || 'M', vk: Math.round(o.vk || 6000), enc: o.enc || '', hw: !!o.hw, cpu: !!o.cpu, adopted: true };
    outs.set(x.id, x); audStart(); KM.changed('nengine');
    return x;
  };
  /** ubah bitrate video output yang sedang berjalan (tanpa berhenti) → true bila encoder menerima */
  N.outBitrate = function (id, kbps) {
    const x = outs.get(id); if (!x || !ready) return Promise.resolve(false);
    if (x.brWait) x.brWait(false);
    cmd('obr ' + id + ' ' + Math.round(kbps));
    return new Promise((res) => { const t = setTimeout(() => { x.brWait = null; res(false); }, 4000); x.brWait = (ok) => { clearTimeout(t); res(ok); }; });
  };
  N.outStop = function (id) {
    const x = outs.get(id); if (!x) return Promise.resolve(null);
    cmd('ostop ' + id);
    return new Promise((res) => { const t = setTimeout(() => { outs.delete(id); audCheck(); res(x); }, 20000); x.stopWait = () => { clearTimeout(t); res(x); }; });
  };
  function oEv(t, rest) {
    const a = rest.split(' '), x = outs.get(a[0]); if (!x) return;
    if (t === 'ostarted') { x.enc = a[1] === '-' ? '' : new TextDecoder().decode(new Uint8Array((a[1].match(/../g) || []).map((h) => parseInt(h, 16)))); x.hw = a[2] === '1'; x.cpu = a[3] === '1'; if (x.wait) x.wait.res(); x.wait = null; }
    else if (t === 'oerr') { x.err = rest.slice(a[0].length + 1); if (x.wait) { x.wait.rej(new Error(x.err)); x.wait = null; } else KM.toast('Output native: ' + x.err, 'warn', 7000); }
    else if (t === 'ostopped') { x.frames = +a[1] || 0; x.skipped = +a[2] || 0; outs.delete(a[0]); audCheck(); if (x.stopWait) x.stopWait(); else if (x.onEnd) x.onEnd(x); }
  }
  // audio Program → PCM s16le stereo 48 kHz → mesin native
  let actx = null, anode = null, asrc = null, abuf = [], alen = 0, abus = '';
  const AW = `class P extends AudioWorkletProcessor { process(inp) { const c = inp[0]; if (c && c.length) { const l = c[0], r = c[1] || c[0], o = new Int16Array(l.length * 2);
    for (let i = 0; i < l.length; i++) { const a = Math.max(-1, Math.min(1, l[i])), b = Math.max(-1, Math.min(1, r[i])); o[i * 2] = a * 32767; o[i * 2 + 1] = b * 32767; }
    this.port.postMessage(o, [o.buffer]); } return true; } } registerProcessor('klm-pcm', P);`;
  async function audStart() {
    if (N.mixOn && N.mixOn()) { audStop(); return; } // mixer audio native: Master/bus dicampur di mesin
    const bus = ([...outs.values()].find((x) => !x.iso) || {}).bus || 'M';
    if (actx && abus === bus) return;
    audStop(); abus = bus;
    try {
      actx = new AudioContext({ sampleRate: 48000 });
      await actx.audioWorklet.addModule(URL.createObjectURL(new Blob([AW], { type: 'text/javascript' })));
      asrc = actx.createMediaStreamSource(KM.audio.streamOf(bus));
      anode = new AudioWorkletNode(actx, 'klm-pcm', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
      const g = actx.createGain(); g.gain.value = 0;
      asrc.connect(anode); anode.connect(g); g.connect(actx.destination);
      anode.port.onmessage = (e) => {
        abuf.push(e.data); alen += e.data.length;
        if (alen >= 1920) { const o = new Int16Array(alen); let k = 0; for (const b of abuf) { o.set(b, k); k += b.length; } abuf = []; alen = 0; if (outs.size || RB.state) window.klm.send('nengine:aud', o.buffer); }
      };
      if (actx.state !== 'running') actx.resume().catch(() => {});
    } catch (e) { console.warn('audio output native', e); KM.toast('Audio output native gagal: ' + e.message + ' — rekaman tanpa suara', 'warn', 7000); }
  }
  function audStop() { try { asrc && asrc.disconnect(); anode && anode.disconnect(); } catch (e) {} try { actx && actx.close(); } catch (e) {} actx = anode = asrc = null; abuf = []; alen = 0; }
  function audCheck() { if (!outs.size && !RB.state) audStop(); }

  // ---------- KLM Native M6: replay buffer (N detik terakhir Program, disimpan dengan satu tombol / hotkey) ----------
  const RB = KM.rbuf = { state: false, secs: 0, last: '', wait: null, saveWait: null };
  RB.on = () => RB.state;
  RB.start = function () {
    if (!el() || !running || !ready) return Promise.resolve('mesin native belum aktif');
    if (RB.state) return Promise.resolve(true);
    const st = KM.settings, b = st.replayBuf || {};
    cmd(['rbuf', st.width, st.height, st.fps, Math.round(b.vk || st.recVideoKbps || 8000), Math.round(st.recAudioKbps || 160), Math.round(b.secs || 30)].join(' '));
    return new Promise((res) => { RB.wait = res; setTimeout(() => { if (RB.wait === res) { RB.wait = null; res('mesin native tidak menjawab'); } }, 8000); });
  };
  RB.stop = function () { if (running) cmd('rbuf stop'); RB.state = false; audCheck(); KM.changed('rbuf'); };
  RB.save = async function () {
    if (!RB.state) { KM.toast('Replay buffer belum aktif', 'warn'); return ''; }
    const folder = await KM.defaultFolder('rec'), ts = KM.joinPath(folder, 'Replay-' + KM.stamp() + '.mpg'); // aliran MPEG mesin → dikemas ulang jadi .mp4
    cmd('rbuf save ' + hexStr(ts));
    const r = await new Promise((res) => { RB.saveWait = res; setTimeout(() => { if (RB.saveWait === res) { RB.saveWait = null; res({ err: 'mesin native tidak menjawab' }); } }, 15000); });
    if (r.err) { KM.toast('Replay buffer: ' + r.err, 'warn', 6000); return ''; }
    let out = ts; try { out = await window.klm.invoke('media:remux', ts); } catch (e) {}
    RB.last = out; KM.toast('⏺ Replay ' + r.secs.toFixed(0) + ' detik terakhir tersimpan: ' + out, 'ok', 6000);
    if (KM.obs) KM.obs.event('ReplayBufferSaved', { savedReplayPath: out }, 64);
    KM.changed('rbuf'); return out;
  };
  RB.toggle = () => (RB.state ? RB.stop() : RB.start().then((r) => { if (r !== true) KM.toast('Replay buffer: ' + r, 'warn', 6000); else KM.toast('Replay buffer aktif — ' + RB.secs + ' detik terakhir siap disimpan (hotkey ReplayBufferSave)', 'ok', 5000); }));
  // ---------- KLM Native N3: penyangga replay multi-kamera (rring) ----------
  const rings = N.rings = new Map(); // rid → { on, secs, waits: [] }
  N.ringUsable = () => el() && running && ready && KM.settings.nativeEngine === true;
  N.ringStart = function (rid, inp, secs) {
    const src = inp ? (spec(inp) ? eidOf(inp) : '') : '@pgm'; if (!src) return false;
    const st = KM.settings, rs = st.replay || {};
    const w = Math.min(st.width, rs.nWidth || 1280) & ~1, hh = Math.round(w * st.height / st.width) & ~1;
    rings.set(rid, { on: false, secs: 0, waits: [], inp: inp ? inp.id : '' });
    cmd(['rring', rid, src, w, hh, st.fps, Math.round(rs.vk || 6000), Math.round(secs || rs.seconds || 15)].join(' '));
    return true;
  };
  N.ringStop = (rid) => { if (running) cmd('rring ' + rid + ' stop'); rings.delete(rid); };
  N.ringSave = (rid, secs, path) => new Promise((res) => {
    const r = rings.get(rid); if (!r) return res({ err: 'sudut tidak aktif' });
    r.waits.push(res); cmd('rring ' + rid + ' save ' + (+secs || 8) + ' ' + hexStr(path));
    setTimeout(() => { const i = r.waits.indexOf(res); if (i >= 0) { r.waits.splice(i, 1); res({ err: 'mesin tidak menjawab' }); } }, 15000);
  });
  function rrEv(t, rest) {
    const a = rest.split(' '), r = rings.get(a[0]);
    if (t === 'rris') { if (r) { r.on = a[1] === '1'; r.secs = +a[2] || 0; } KM.changed('replay'); }
    else if (t === 'rrsaved') { if (r && r.waits.length) r.waits.shift()({ path: new TextDecoder().decode(new Uint8Array((a[1].match(/../g) || []).map((x) => parseInt(x, 16)))), secs: +a[2] || 0 }); }
    else if (t === 'rrerr') { const m = rest.slice(a[0].length + 1); if (r && r.waits.length) r.waits.shift()({ err: m }); else { if (r) r.err = m; KM.toast('Replay: ' + m, 'warn', 5000); } }
  }
  // ---------- KLM Native N4: pengirim NDI langsung dari mesin (video GPU + audio Master) & Fill & Key ----------
  const ndis = N.ndis = new Map(); // id → { name, mode, ok, err, conns, frames, wait }
  N.ndiUsable = () => el() && running && ready && KM.settings.nativeEngine === true;
  // mode: 'pgm' | 'key' (Fill & Key: hanya grafis/overlay di atas transparan) | input (ISO)
  N.ndiStart = (id, name, w, h, mode, fps) => new Promise((res) => {
    if (!N.ndiUsable()) return res({ err: 'mesin native tidak aktif' });
    const n = { name, mode: mode || 'pgm', ok: false, err: '', conns: 0, frames: 0, wait: res };
    ndis.set(id, n);
    let src = n.mode; if (src !== 'pgm' && src !== 'key') { const inp = KM.getInput(src); src = inp && spec(inp) ? eidOf(inp) : ''; if (!src) { ndis.delete(id); return res({ err: 'input belum di mesin' }); } }
    cmd(['ndi', id, hexStr(name), w & ~1, h & ~1, src, fps || KM.settings.fps].join(' '));
    setTimeout(() => { if (n.wait) { n.wait = null; ndis.delete(id); res({ err: 'mesin tidak menjawab' }); } }, 8000);
  });
  N.ndiStop = (id) => { if (running && ndis.has(id)) cmd('ndi ' + id + ' -'); ndis.delete(id); };
  function ndiEv(t, rest) {
    const a = rest.split(' '), n = ndis.get(a[0]); if (!n) return;
    if (t === 'ndiok') { n.ok = true; if (n.wait) { const w = n.wait; n.wait = null; w({ ok: true }); } }
    else if (t === 'ndierr') { n.err = rest.slice(a[0].length + 1); if (n.wait) { const w = n.wait; n.wait = null; ndis.delete(a[0]); w({ err: n.err }); } else KM.toast('NDI: ' + n.err, 'warn', 6000); }
    else if (t === 'ndist') { n.conns = +a[1] || 0; n.frames = +a[2] || 0; KM.changed('ndi'); }
    else if (t === 'ndioff') { /* dihentikan */ }
  }
  function rbEv(t, rest) {
    const a = rest.split(' ');
    if (t === 'rbis') { RB.state = a[0] === '1'; RB.secs = +a[1] || 0; if (RB.state) audStart(); else audCheck(); if (RB.wait) { const w = RB.wait; RB.wait = null; w(RB.state ? true : 'gagal'); } KM.changed('rbuf'); }
    else if (t === 'rberr') { const m = rest; if (RB.wait) { const w = RB.wait; RB.wait = null; w(m); } else if (RB.saveWait) { const w = RB.saveWait; RB.saveWait = null; w({ err: m }); } else KM.toast('Replay buffer: ' + m, 'warn', 6000); }
    else if (t === 'rbsaved') { if (RB.saveWait) { const w = RB.saveWait; RB.saveWait = null; w({ path: new TextDecoder().decode(new Uint8Array((a[0].match(/../g) || []).map((x) => parseInt(x, 16)))), secs: +a[1] || 0 }); } }
  }

  // ---------- KLMCAM native (Fase 4a): frame H.264 terenkode → dekoder GPU mesin native ----------
  const kcams = new Map(); // id dekoder → { ok, err, w, h, dxva, last, codec, n }
  N.kcams = kcams;
  const kidOf = (inp) => 'k' + String(inp.id).replace(/[^\w]/g, '').slice(0, 30);
  N.kWant = () => el() && running && ready && KM.settings.nativeEngine === true && KM.settings.nativeKlmcam !== false && !!window.MediaStreamTrackProcessor;
  let kWorker = null;
  // Pekerja (worker) menyalin tiap frame H.264 dan — bila ada — mengirimnya LANGSUNG ke proses utama lewat MessagePort
  // (tidak lewat thread utama KLM yang sibuk menggambar UI → tidak ada jeda/jitter tambahan). Cap waktu = cap waktu RTP
  // dari HP (90 kHz, dibuka lilitannya) → mesin native menayangkan frame menurut irama aslinya, mulus.
  // ---------- KLMCAM → mesin native: frame yang SUDAH didekode Chromium ----------
  // Dulu: frame H.264 terenkode diteruskan ke dekoder buatan sendiri di mesin (urutan frame, frame_num, frame kunci, jadwal sendiri).
  // Setiap paket Wi-Fi yang hilang/terlambat membuat gambar berhenti menunggu frame kunci, dan saat dekoder tertahan >3 dtk
  // monitor berpindah ke tampilan cadangan lalu kembali (kedip). Sekarang: WebRTC Chromium yang mendekode (penyangga jitter,
  // kirim ulang paket, penyamaran paket hilang, irama tayang — sama seperti video call), pekerja (worker) hanya menyalin frame
  // jadi (NV12) dan mengirimnya langsung ke proses utama → mesin native. Frame tidak saling bergantung: frame yang terlewat
  // tidak pernah membuat gambar berhenti atau rusak, dan codec apa pun (H.264/VP8/VP9/AV1) bisa.
  // Resolusi tinggi dari HP (2K / 4K): frame diperkecil di GPU (WebGL2, tetap di pekerja) ke ukuran OUTPUT sebelum disalin →
  // data yang menyeberang ke mesin native tidak lebih besar dari yang ditayangkan (4K→1080p: 4× lebih ringan), langsung NV12.
  // Jalur yang sama menggantikan jalur kanvas BGRA yang lambat untuk frame tekstur GPU.
  const KR = window.KLM_KR; // kode pekerja: src/js/kworker.js (juga dipakai proses kamera terpisah)
  function kw() {
    if (kWorker) return kWorker;
    kWorker = new Worker(URL.createObjectURL(new Blob([KR], { type: 'text/javascript' })));
    // jalur langsung pekerja → proses utama (MessagePort): frame tidak menunggu thread utama KLM
    try { const ch = new MessageChannel(); window.postMessage('klm-kport', '*', [ch.port2]); kWorker.postMessage({ port: ch.port1 }, [ch.port1]); } catch (e) {}
    kWorker.onmessage = (e) => { const m = e.data || {}; if (m.st) for (const [id, st] of m.st) { const k = kcams.get(id); if (k) k.raw = st; } };
    return kWorker;
  }
  // dipanggil link.js untuk tiap penerima video KLMCAM (juga saat menyambung ulang)
  N.kAttach = function (inp, receiver) {
    if (!el() || !receiver || !receiver.track || !window.MediaStreamTrackProcessor) return;
    const id = kidOf(inp);
    let k = kcams.get(id); if (!k) { k = { ok: false, err: '', last: 0, n: 0 }; kcams.set(id, k); }
    k.err = ''; k.codec = ''; receiver.__klmK = id;
    const w = kw(), on = N.kWant();
    kOut();
    // salinan trek dipindahkan ke pekerja (frame tidak melewati thread utama halaman); bila tidak bisa, aliran frame yang dipindah
    const t2 = receiver.track.clone();
    try { w.postMessage({ add: id, on, track: t2 }, [t2]); }
    catch (e) {
      try { const rd = new MediaStreamTrackProcessor({ track: t2, maxBufferSize: 2 }).readable; w.postMessage({ add: id, on, readable: rd }, [rd]); }
      catch (e2) { k.err = 'KLMCAM ke mesin native: ' + e2.message; try { t2.stop(); } catch (e3) {} }
    }
  };
  // ukuran output → pekerja memperkecil frame HP yang lebih besar (2K/4K) ke ukuran ini di GPU
  function kOut() { if (kWorker) kWorker.postMessage({ out: [+KM.settings.width || 1920, +KM.settings.height || 1080] }); }
  N.kOut = kOut;
  N.kOutTest = (w, h) => { if (kWorker) kWorker.postMessage({ out: [w, h] }); }; // uji otomatis: paksa perkecil di GPU
  function kSync() { // nyalakan / matikan penerusan sesuai keadaan mesin
    if (!kWorker) return;
    kOut();
    for (const [id] of kcams) {
      const k = kcams.get(id);
      if (k.host) continue; // dipegang proses kamera terpisah (N6): dekodernya diurus proses itu
      const inp = k.bridge ? KM.getInput(k.bridge) : KM.state.inputs.find((i) => i.type === 'klmcam' && kidOf(i) === id);
      if (!inp || (k.bridge && !bridgeOf(inp))) { kWorker.postMessage({ del: id }); cmd('kdecoff ' + id); kcams.delete(id); if (k.bridge) gDrop(k.bridge); continue; }
      kWorker.postMessage((k.bridge ? gWant() : N.kWant()) ? { on: id } : { off: id });
    }
  }
  N.kSync = kSync;
  // KLM N6: input KLMCAM / Call yang koneksinya dipegang proses kamera terpisah → frame datang dari proses itu dengan id yang sama
  N.kHost = function (inp, on) {
    const id = kidOf(inp);
    if (!on) { const k = kcams.get(id); if (k && k.host) kcams.delete(id); return; }
    let k = kcams.get(id); if (!k || !k.host) { k = { ok: false, err: '', last: 0, n: 0, host: true }; kcams.set(id, k); }
  };
  function kEv(t, rest) {
    const a = rest.split(' '), k = kcams.get(a[0]); if (!k) return;
    if (t === 'kok') { k.ok = true; k.err = ''; k.w = +a[1]; k.h = +a[2]; k.dxva = a[3] === '1'; k.last = Date.now(); } // frame tayang → galat lama tidak berlaku lagi
    else if (t === 'kerr') { k.err = rest.slice(a[0].length + 1); }
  }
  // ---------- KLM Native M3: jembatan universal ----------
  // Input yang belum punya jalur native sendiri (KLM Call, Mirroring HP/AirPlay, Instant Replay, UTC Acara / UTC Score sebagai
  // input, kamera / tangkap layar yang jatuh ke jalur biasa) dikirim ke mesin sebagai frame jadi lewat pekerja KLMCAM (NV12,
  // diperkecil di GPU). Hasilnya SEMUA input bisa tampil di monitor native → rekam & streaming selalu lewat mesin native
  // (tidak lagi jatuh ke jalur kanvas KLM karena ada satu input yang "belum didukung"). Input yang tidak sedang tampil di
  // Program/Preview dikirim ±5 fps (cukup untuk kartu input & MultiView), yang tampil dengan fps penuh.
  const BRIDGE_TYPES = new Set(['call', 'mirror', 'replay', 'utc', 'score']);
  const gidOf = (inp) => 'g' + String(inp.id).replace(/\W/g, '').slice(0, 30);
  const gWant = () => el() && running && ready && KM.settings.nativeEngine === true && KM.settings.nativeBridge !== false && !!window.MediaStreamTrackProcessor;
  const gs = new Map(); // inp.id → { kind:'track'|'canvas', track, cv, g, src, last, full }
  /** cara menjembatani input ini: 'track' (punya trek video WebRTC/kamera), 'canvas' (sumber digambar KLM), atau '' */
  function bridgeOf(inp) {
    if (!inp || !gWant() || inp.rt.host) return '';
    const t = KM.inputTypes[inp.type]; if (!t || t.noVideo || hasLayers(inp)) return '';
    const vt = inp.rt.stream && inp.rt.stream.getVideoTracks().find((x) => x.readyState === 'live');
    if (inp.type === 'call') return vt ? 'track' : 'canvas';
    // KLMCAM yang HP-nya belum tersambung / frame-nya belum tiba: gambar "menunggu HP" dari KLM dikirim ke mesin (bukan hitam di rekaman/live)
    if (inp.type === 'klmcam') { const k = kcams.get(kidOf(inp)); return k && k.ok && !k.err && Date.now() - k.last < 30000 ? '' : 'canvas'; }
    // UTC Acara / Score sebagai input: grafisnya sudah tayang native sebagai lapisan DSK → dijembatani hanya saat input itu sendiri
    // di Program (output tetap native); di Preview/daftar input digambar KLM seperti dulu (beban tampilan tidak bertambah)
    if (inp.type === 'utc' || inp.type === 'score') return inp.id === KM.state.programId || KM.engine.isLive(inp) ? 'canvas' : '';
    if (BRIDGE_TYPES.has(inp.type)) return 'canvas';
    if ((inp.type === 'camera' && !inp.rt.ncam) || (inp.type === 'screen' && !/^(screen|window):/.test((inp.opts || {}).sourceId || ''))) return vt ? 'track' : '';
    return '';
  }
  N.bridgeOf = bridgeOf;
  function gDrop(iid) { const g = gs.get(iid); if (!g) return; gs.delete(iid); try { g.track && g.track.stop(); } catch (e) {} }
  function gSpec(inp) { const k = kcams.get(gidOf(inp)); return k && k.bridge && k.ok && !k.err ? 'cam' : null; }
  function gAttach(inp, kind) {
    const id = gidOf(inp), w = kw(); gDrop(inp.id);
    let k = kcams.get(id); if (!k) { k = { ok: false, err: '', last: 0, n: 0, bridge: inp.id }; kcams.set(id, k); }
    k.err = ''; kOut();
    const g = { kind, track: null, cv: null, g: null, last: 0, full: null, vt: null };
    if (kind === 'track') { g.vt = inp.rt.stream.getVideoTracks().find((x) => x.readyState === 'live'); g.track = g.vt.clone(); }
    else { g.cv = document.createElement('canvas'); g.cv.width = 16; g.cv.height = 16; g.g = g.cv.getContext('2d'); g.track = g.cv.captureStream(0).getVideoTracks()[0]; }
    gs.set(inp.id, g);
    const t2 = g.track.clone(); // salinan dipindah ke pekerja; aslinya dipakai requestFrame() (kanvas)
    try { w.postMessage({ add: id, on: true, track: t2 }, [t2]); }
    catch (e) { try { const rd = new MediaStreamTrackProcessor({ track: t2, maxBufferSize: 2 }).readable; w.postMessage({ add: id, on: true, readable: rd }, [rd]); } catch (e2) { k.err = 'jembatan native: ' + e2.message; } }
  }
  // tiap frame mesin JS KLM: sumber digambar (Replay / UTC / Mirroring hanya menggambar saat diminta) & frame dikirim
  function gTick() {
    const want = gWant(), now = performance.now(), W = +KM.settings.width || 1920, H = +KM.settings.height || 1080;
    for (const iid of [...gs.keys()]) if (!want || !KM.getInput(iid)) { const id = 'g' + String(iid).replace(/\W/g, '').slice(0, 30); gDrop(iid); if (kcams.has(id)) { if (kWorker) kWorker.postMessage({ del: id }); cmd('kdecoff ' + id); kcams.delete(id); } }
    if (!want) return;
    for (const inp of KM.state.inputs) {
      const kind = bridgeOf(inp); let g = gs.get(inp.id);
      if (!kind) { if (g) { gDrop(inp.id); const id = gidOf(inp); if (kWorker) kWorker.postMessage({ del: id }); cmd('kdecoff ' + id); kcams.delete(id); } continue; }
      if (!g || g.kind !== kind || (kind === 'track' && (!g.vt || g.vt.readyState !== 'live' || !inp.rt.stream.getVideoTracks().includes(g.vt)))) { gAttach(inp, kind); g = gs.get(inp.id); if (!g) continue; }
      const full = inp.id === KM.state.programId || inp.id === KM.state.previewId || KM.engine.isLive(inp);
      if (kind === 'track') { if (g.full !== full && kWorker) { g.full = full; kWorker.postMessage({ gap: [gidOf(inp), full ? 0 : 200] }); } continue; }
      if (!full && now - g.last < 200) continue;
      let s = null; try { s = KM.inputTypes[inp.type].source(inp); } catch (e) {}
      if (!s || !s.src || !s.w || !s.h) continue;
      const sc = Math.min(1, W / s.w, H / s.h), cw = Math.max(16, Math.round(s.w * sc / 2) * 2), ch = Math.max(16, Math.round(s.h * sc / 2) * 2);
      if (g.cv.width !== cw || g.cv.height !== ch) { g.cv.width = cw; g.cv.height = ch; }
      try {
        g.g.fillStyle = '#000'; g.g.fillRect(0, 0, cw, ch); g.g.drawImage(s.src, 0, 0, cw, ch); g.last = now;
        // isi tidak berubah (tulisan "menunggu tamu", grafis diam) → cukup 1 frame/detik; data NV12 tidak membanjiri pipa mesin
        const sg = canvasSig(g.cv) + ':' + cw + 'x' + ch;
        if (sg !== g.sig || now - (g.sentAt || 0) > 1000) { g.sig = sg; g.sentAt = now; g.track.requestFrame && g.track.requestFrame(); }
      } catch (e) {}
    }
  }
  KM.on('frame', () => { try { gTick(); } catch (e) { if (!N._gWarn) { N._gWarn = 1; console.warn('[nengine] jembatan universal', e); } } });
  N.gStats = () => [...gs].map(([iid, g]) => { const k = kcams.get('g' + String(iid).replace(/\W/g, '').slice(0, 30)) || {}; return { inp: iid, kind: g.kind, ok: !!k.ok, err: k.err || '', raw: k.raw || null }; });

  // ---------- KLM Native M4: monitor luar & MultiView milik mesin ----------
  // Output layar penuh di monitor ke-2 (proyektor / TV / LED) = jendela mesin native sendiri, bukan jendela Chromium: tetap
  // tayang walau tampilan KLM macet, crash, atau dimuat ulang, dan tidak membebani tampilan (kanvas Program tidak perlu dicat).
  const mons = new Map(); // n → { src, display, ok, err }
  N.mons = mons;
  N.monUsable = () => el() && running && ready && KM.settings.nativeEngine === true && KM.settings.nativeMon !== false;
  N.monOpen = async function (mode, display) {
    if (!N.monUsable()) return null;
    const ds = await window.klm.invoke('nengine:displays').catch(() => []), d = ds[display];
    if (!d) return null;
    let n = 1; while (mons.has(n) && n < 8) n++;
    const src = mode === 'multiview' ? 'MV' : /^src:[\w.-]{1,64}$/.test(mode) ? mode.slice(4) : '@pgm'; // src:<id> = input apa pun (mis. Mix = Program kedua)
    const m = { n, src, display, ok: false, err: '', mode, inp: (KM.state.inputs.find((i) => src !== '@pgm' && src !== 'MV' && eidOf(i) === src) || {}).id || '' };
    mons.set(n, m);
    cmd('mon ' + n + ' ' + d.x + ' ' + d.y + ' ' + d.w + ' ' + d.h + ' ' + src);
    return await new Promise((res) => { m.wait = res; setTimeout(() => { if (m.wait) { m.wait = null; mons.delete(n); res(null); } }, 4000); });
  };
  N.eidOf = (inp) => (inp && spec(inp) ? eidOf(inp) : '');
  let teleOn = false;
  N.teleMode = (on) => { teleOn = !!on; if (running && ready) cmd('tele ' + (teleOn ? 1 : 0)); };
  N.monClose = function (n) { if (!mons.has(n)) return; mons.delete(n); cmd('mon ' + n + ' -'); if (KM.engine.extSync) KM.engine.extSync(); };
  N.monCloseAll = function () { for (const n of [...mons.keys()]) N.monClose(n); };
  function monEv(t, rest) {
    const a = rest.split(' '), n = +a[0];
    if (t === 'monok') { const m = mons.get(n); if (m) { m.ok = true; if (m.wait) { m.wait(m); m.wait = null; } if (KM.engine.extSync) KM.engine.extSync(); } }
    else if (t === 'monerr') { const m = mons.get(n); if (m) { m.err = rest; if (m.wait) { m.wait(null); m.wait = null; } mons.delete(n); } }
    else if (t === 'monoff') { if (mons.delete(n) && KM.engine.extSync) KM.engine.extSync(); }
    else if (t === 'monis') { if (!mons.has(n)) { mons.set(n, { n, src: a[1], display: -1, ok: true, err: '', mode: a[1] === 'MV' ? 'multiview' : 'program', adopted: true }); if (KM.engine.extSync) KM.engine.extSync(); } } // tetap tayang dari sebelum tampilan dimuat ulang
  }
  N.monEv = monEv;
  // jam MultiView (KLM Native M7): kanvas kecil transparan, digambar ulang tiap detik → dikirim ke mesin saat berubah
  let clkC = null, clkS = '';
  function mvClock() {
    if (!clkC) { clkC = document.createElement('canvas'); clkC.width = 300; clkC.height = 64; }
    const d = new Date(), t = [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':');
    if (t !== clkS) {
      clkS = t; const g = clkC.getContext('2d'); g.clearRect(0, 0, 300, 64);
      g.fillStyle = 'rgba(0,0,0,.72)'; g.beginPath(); if (g.roundRect) g.roundRect(0, 0, 300, 64, 12); else g.rect(0, 0, 300, 64); g.fill();
      g.fillStyle = '#fff'; g.font = '700 44px ui-monospace, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 150, 34);
    }
    return clkC;
  }
  // MultiView native: komposisi "MV" = Preview + Program + 8 input (tata letak sama dengan MultiView KLM)
  let mvSent = '', mvAt = 0;
  function mvSync() {
    if (![...mons.values()].some((m) => m.src === 'MV')) { mvSent = ''; return; }
    const now = performance.now(); if (now - mvAt < 150) return; mvAt = now;
    const S = KM.state, E = KM.engine, pw = 1920, ph = 1080;
    const cell = (src, x, y, w, h, text, col, thick) => {
      const out = [];
      const L = text ? gridLabel(text, 22, Math.round(w * pw)) : null;
      out.push([src || '-', num(x), num(y), num(w), num(h), 3, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, '-', '000000', 0, L ? L.id : '-', num(x + 6 / pw), num(y + h - (L ? L.h + 6 : 0) / ph), num(L ? L.w / pw : 0), num(L ? L.h / ph : 0)].join(','));
      const lx = thick / pw, ly = thick / ph;
      out.push(fillTok(x, y, w, ly, col), fillTok(x, y + h - ly, w, ly, col), fillTok(x, y, lx, h, col), fillTok(x + w - lx, y, lx, h, col));
      return out;
    };
    const pv = KM.getInput(S.previewId), toks = [fillTok(0, 0, 1, 1, '0b0c10')];
    toks.push(...cell('@pvw', 0, 0, 0.5, 0.5, 'PREVIEW ' + (pv ? KM.inputNum(pv) + ' ' + pv.title : ''), '22c55e', 6));
    toks.push(...cell('@pgm', 0.5, 0, 0.5, 0.5, 'PROGRAM', 'ef4444', 6));
    S.inputs.slice(0, 8).forEach((inp, i) => {
      const tl = E.tallyOf(inp), sp = spec(inp);
      toks.push(...cell(sp ? eidOf(inp) : '-', (i % 4) * 0.25, 0.5 + Math.floor(i / 4) * 0.25, 0.25, 0.25, (i + 1) + '  ' + inp.title, tl === 'program' ? 'ef4444' : tl === 'preview' ? '22c55e' : '333333', tl === 'program' || tl === 'preview' ? 6 : 2));
    });
    const ck = media.get('mvclk'); if (ck && ck.ok) toks.push(['mvclk', num(0.5 - 150 / pw), num(0.5 - 76 / ph), num(300 / pw), num(64 / ph), 3, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, '-', '-', 0, '-', 0, 0, 0, 0].join(','));
    const line = ['comp', 'MV', '-', 1, 0, '-'].concat(toks).join(' ');
    if (line !== mvSent) { mvSent = line; cmd(line); }
  }
  KM.on('frame', () => { if (mons.size && running && ready) { try { mvSync(); } catch (e) {} } });

  /** berapa kali gambar KLMCAM ini tersendat > 0,3 dtk (tidak ada frame dari WebRTC) dalam 60 detik terakhir */
  N.kPauses = (inp) => { const k = inp && kcams.get(kidOf(inp)); return k && k.raw ? k.raw.gaps || 0 : 0; };

  // ---------- kamera native (Fase 3) ----------
  const cams = new Map(); // id kamera → { users:Set, key, w, h, fps, ok, err, frames, cur:{imp,vf}, wait:[] }
  N.cams = cams;
  const hexStr = (s) => { if (!s) return '-'; return [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join(''); };
  const camIdOf = (key) => { let h = 2166136261; for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); } return 'c' + (h >>> 0).toString(36); };
  N.camUsable = () => el() && running && ready && KM.settings.nativeEngine === true && KM.settings.nativeCam !== false;
  N.camOpen = function (inp, label, o) {
    const test = o.deviceId === 'klm-native-test';
    const key = test ? 'test' : (label || 'default') + '@' + o.width + 'x' + o.height + '@' + o.fps;
    const id = camIdOf(key);
    if (inp.rt.ncam && inp.rt.ncam !== id) N.camClose(inp);
    let c = cams.get(id);
    if (!c) {
      c = { id, users: new Set(), key, ok: false, err: '', frames: 0, cur: null, wait: [] };
      cams.set(id, c);
      if (test) cmd('camtest ' + id + ' ' + (o.width | 0) + ' ' + (o.height | 0) + ' ' + (o.fps | 0));
      else cmd('cam ' + id + ' ' + (o.width | 0) + ' ' + (o.height | 0) + ' ' + (o.fps | 0) + ' ' + hexStr(label));
      cmd('camexp ' + id + ' 1');
    }
    c.users.add(inp.id); inp.rt.ncam = id;
    if (c.ok) return Promise.resolve(c);
    return new Promise((res, rej) => {
      const t = setTimeout(() => { c.wait = c.wait.filter((x) => x.res !== res); rej(new Error('mesin native tidak menjawab')); }, 9000);
      c.wait.push({ res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  function camFree(c) { if (c.cur) { try { c.cur.vf.close(); } catch (e) {} try { c.cur.imp.release(); } catch (e) {} c.cur = null; } }
  N.camClose = function (inp) {
    const id = inp.rt.ncam; inp.rt.ncam = null; if (!id) return;
    const c = cams.get(id); if (!c) return;
    c.users.delete(inp.id);
    if (!c.users.size) { cmd('camoff ' + id); camFree(c); cams.delete(id); }
  };
  function camEv(t, rest) {
    const sp = rest.indexOf(' '), id = sp < 0 ? rest : rest.slice(0, sp), c = cams.get(id); if (!c) return;
    if (t === 'camok') { const a = rest.split(' '); c.ok = true; c.w = +a[1]; c.h = +a[2]; c.fps = +a[3]; c.err = ''; c.wait.splice(0).forEach((w) => w.res(c)); }
    else {
      c.err = rest.slice(sp + 1); const was = c.ok; c.ok = false;
      c.wait.splice(0).forEach((w) => w.rej(new Error(c.err)));
      // kamera putus / gagal saat berjalan → input membuka ulang (lewat mesin native lagi, atau jalur biasa bila gagal terus)
      if (was) for (const uid of [...c.users]) { const inp = KM.getInput(uid); if (inp && inp.rt.reopen) { inp.rt.nfail = (inp.rt.nfail || 0) + 1; inp.rt.reopen(); } }
    }
  }
  N.camFrame = function (imp, id, meta) {
    const c = cams.get(id);
    if (!c) {
      const m = media.get(id); // Tahap 2: frame file video / aliran dari mesin
      if (!m || !m.exp) { try { imp.release(); } catch (e) {} return; }
      let vf; try { vf = imp.getVideoFrame(); } catch (e) { try { imp.release(); } catch (x) {} return; }
      const first = !m.seen; m.seen = true; mFree(m); m.cur = { imp, vf }; if (first) KM.changed('input'); // sekali saja (bukan tiap ekspor menyala)
      return;
    }
    let vf; try { vf = imp.getVideoFrame(); } catch (e) { try { imp.release(); } catch (x) {} return; }
    camFree(c); c.cur = { imp, vf }; c.frames++;
    if (c.frames === 1) KM.changed('input');
  };
  // Web Browser offscreen: frame GPU untuk mixer (mesin native menerima tekstur yang sama langsung dari proses utama)
  N.osrWanted = () => el() && KM.settings.nativeEngine === true;
  N.osrFrame = function (imp, id, meta) {
    const inp = KM.state.inputs.find((i) => i.type === 'browser' && i.rt.osr && String(i.rt.winId) === String(id));
    if (!inp) { try { imp.release(); } catch (e) {} return; }
    let vf; try { vf = imp.getVideoFrame(); } catch (e) { try { imp.release(); } catch (x) {} return; }
    const old = inp.rt.osrF; inp.rt.osrF = { imp, vf };
    if (old) { try { old.vf.close(); } catch (e) {} try { old.imp.release(); } catch (e) {} }
    if (!old) KM.changed('input');
  };
  N.camSrc = (id) => { const c = cams.get(id); return c && c.cur ? { src: c.cur.vf, w: c.cur.vf.displayWidth, h: c.cur.vf.displayHeight } : null; };
  N.camErr = (id) => { const c = cams.get(id); return c ? c.err : ''; };
  // mesin berhenti → kamera native hilang: input kamera dibuka ulang (jalur biasa sampai mesin siap lagi)
  function camLost() {
    for (const c of cams.values()) { camFree(c); c.wait.splice(0).forEach((w) => w.rej(new Error('mesin native berhenti'))); }
    const users = [...cams.values()].flatMap((c) => [...c.users]);
    for (const c of cams.values()) for (const uid of c.users) pcmStop(uid, c.id);
    cams.clear();
    for (const uid of users) { const inp = KM.getInput(uid); if (inp) { inp.rt.ncam = null; inp.rt.reopen && inp.rt.reopen(); } }
  }
  function camReopen() { if (!N.camUsable()) return; for (const inp of KM.state.inputs) if (inp.type === 'camera' && !inp.rt.ncam && inp.rt.reopen && !(inp.rt.nfail >= 3)) inp.rt.reopen(); }
  N.camReopenAll = () => { for (const inp of KM.state.inputs) if (inp.type === 'camera' && inp.rt.reopen) { inp.rt.nfail = 0; inp.rt.reopen(); } };

  // mesin dinyalakan saat KLMCAM sudah tersambung → pasang penerus di penerima yang sudah ada (tanpa menyambung ulang HP)
  function kAttachAll() {
    if (!KM.link || !KM.link.peers) return;
    for (const p of KM.link.peers.values()) {
      const inp = p.inputId && KM.getInput(p.inputId);
      if (!inp || inp.type !== 'klmcam' || !p.pc) continue;
      for (const r of p.pc.getReceivers()) if (r.track && r.track.kind === 'video' && r.__klmK !== kidOf(inp)) N.kAttach(inp, r);
    }
  }

  // dinyalakan otomatis (KLM Native) tetapi PC tanpa GPU (hanya penggambar perangkat lunak Windows): mesin native justru
  // lebih berat → kembali ke jalur biasa. Masih bisa dinyalakan manual di Pengaturan → Performa.
  function autoOff(adapter) {
    return false; // mesin native selalu aktif, juga di PC tanpa GPU (penggambar perangkat lunak Windows) — siaran stabil lebih penting
    // eslint-disable-next-line no-unreachable
    if (!KM.settings.nativeAuto || !/basic render|warp/i.test(adapter || '')) return false;
    running = false; ready = false; N.pvw = N.pgm = false; N.state = 'off'; N.adapter = adapter || '';
    KM.settings.nativeEngine = false; KM.settings.nativeAuto = false; KM.saveSettings();
    try { window.klm.invoke('nengine:stop'); } catch (e) {}
    console.info('[KLM] mesin native tidak dinyalakan otomatis: tidak ada GPU (' + adapter + ')');
    KM.changed('nengine');
    return true;
  }
  N.start = async function () {
    if (!el() || running) return;
    running = true; ready = false; N.state = 'memulai'; N.downAt = performance.now();
    // tampilan baru dipulihkan (#pulih): tunggu sesi terakhir selesai dimuat dulu, supaya mesin (yang masih menyiarkan
    // Program terakhir) tidak sempat menerima keadaan kosong → Program tidak berkedip hitam saat tampilan dipulihkan
    if (KM.restoring) { try { await Promise.race([KM.restoring, new Promise((r) => setTimeout(r, 10000))]); } catch (e) {} }
    const r = await window.klm.invoke('nengine:start').catch((e) => ({ state: 'error', msg: e.message }));
    if (r && r.state === 'error') { running = false; N.state = 'gagal: ' + (r.msg || '?'); KM.toast('Mesin video native tidak bisa dimulai: ' + (r.msg || '?'), 'warn', 7000); }
    else if (r && r.state === 'ready' && autoOff(r.adapter)) { /* PC tanpa GPU: tetap jalur biasa */ }
    else if (r && r.state === 'ready') { ready = true; N.state = 'ready'; N.adapter = r.adapter || ''; resetSent(); camReopen(); kAttachAll(); kSync(); cmd('monlist'); cmd('rbuf stat'); if (KM.rec && KM.rec.adoptOuts) setTimeout(() => KM.rec.adoptOuts(), 300); }
    KM.changed('nengine');
  };
  N.stop = function () {
    if (!running) return;
    if (utcWant) { utcWant = false; window.klm.send('nengine:utc', false); } utcErr = '';
    N.pvw = N.pgm = false; // JS langsung menggambar monitor lagi
    for (const k in bus) cmd('rect ' + k + ' 0 0 0 0 0');
    running = false; ready = false; N.state = 'off';
    camLost(); // kamera kembali dibuka jalur biasa
    for (const x of outs.values()) { if (x.stopWait) x.stopWait(); else if (x.onEnd) x.onEnd(x); } outs.clear(); audStop();
    for (const k of kcams.values()) k.ok = false; kSync();
    window.klm.invoke('nengine:stop').catch(() => {});
    KM.changed('nengine');
  };
  // uji: baca 1 piksel monitor native (koordinat 0..1)
  const probeWait = [];
  N.probe = (bus, fx, fy) => new Promise((res) => { if (!running) return res(null); probeWait.push(res); cmd('probe ' + bus + ' ' + (+fx).toFixed(4) + ' ' + (+fy).toFixed(4)); setTimeout(() => { const i = probeWait.indexOf(res); if (i >= 0) { probeWait.splice(i, 1); res(null); } }, 2000); });
  N.utcState = () => ({ want: utcWant, err: utcErr, ready: [...uready], ulay: ulaySent });
  N.set = () => { forceNative(); KM.saveSettings(); N.start(); }; // tidak bisa dimatikan lagi (mesin native = inti siaran)
  N.status = () => (el() ? window.klm.invoke('nengine:status').catch(() => null) : Promise.resolve(null));

  if (el()) {
    window.klm.on('nengine:ev', onEv);
    window.klm.on('nengine:pcm', (d) => { try { N.pcmIn(d); } catch (e) {} });
    KM.on('frame', sync);
    setInterval(coverTick, 80);
    // menu dibuka dengan klik / arahkan kursor → cek segera (tidak menunggu interval)
    const soon = () => requestAnimationFrame(() => { try { coverTick(); } catch (e) {} });
    document.addEventListener('mouseover', (e) => { if (e.target.closest && e.target.closest('.dd')) soon(); }, true);
    document.addEventListener('click', soon, true);
    document.addEventListener('contextmenu', soon, true);
    window.addEventListener('resize', () => { for (const k in bus) bus[k].rect = bus[k].want ? '?' : ''; });
    const boot = () => { N.status().then((s) => { N.available = !!(s && s.available); if (KM.settings.nativeEngine && N.available) setTimeout(N.start, 3000); }); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }
})(window.KM);
