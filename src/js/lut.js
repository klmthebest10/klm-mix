/* KLM - LUT profesional (3D LUT) per input: koleksi bawaan + impor file .cube
   - Bawaan dibuat secara prosedural (tanpa file, 33×33×33) dari resep warna: kurva kontras, CDL (slope/offset/power),
     white balance di ruang linear, split toning, pudar/matte, kompresi highlight, perlindungan warna kulit, dsb.
   - File .cube (DaVinci Resolve, Premiere, LUT kamera, dll.): LUT_3D_SIZE 2..65, DOMAIN_MIN/MAX, juga LUT_1D.
   - Dipakai JS (effects.js, WebGL) dan mesin native (Texture3D, perintah lut3) dengan data yang sama → warna identik.
   Nilai warna = RGB gamma (Rec.709 tampilan) 0..1. */
'use strict';
(function (KM) {
  const N0 = 33;
  const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const toLin = (x) => Math.pow(clamp(x), 2.2), toGam = (x) => Math.pow(Math.max(0, x), 1 / 2.2);
  function rgb2hsv(c) {
    const r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 1e-6) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h /= 6; if (h < 0) h += 1; }
    return [h, mx > 1e-6 ? d / mx : 0, mx];
  }
  function hsv2rgb(h, s, v) {
    h = ((h % 1) + 1) % 1; const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  }
  // bobot "warna kulit" (oranye ±10–45°, saturasi sedang) → dilindungi dari pergeseran warna kreatif
  const skinW = (c) => { const [h, s, v] = rgb2hsv(c); const dh = Math.abs(h - 0.075); return v < 0.12 || s < 0.08 || s > 0.75 ? 0 : Math.max(0, 1 - dh / 0.07) * Math.min(1, s / 0.2); };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 1; return d > 0.5 ? 1 - d : d; };

  // ---------- operasi warna ----------
  const OP = {
    // kontras kurva S di sekitar 0,5 (k > 0 lebih kontras)
    contrast: (k) => (c) => c.map((x) => { const a = 1 + k; x = clamp(x); return x < 0.5 ? 0.5 * Math.pow(2 * x, a) : 1 - 0.5 * Math.pow(2 * (1 - x), a); }),
    // ASC CDL per kanal: (x·slope + offset)^power
    cdl: (sl, of, pw) => (c) => c.map((x, i) => Math.pow(clamp(x * sl[i] + of[i]), pw[i])),
    // white balance / gain di ruang linear, kecerahan (luma) dijaga
    wb: (r, g, b) => { const n = 0.2126 * r + 0.7152 * g + 0.0722 * b; return (c) => [toGam(toLin(c[0]) * r / n), toGam(toLin(c[1]) * g / n), toGam(toLin(c[2]) * b / n)]; },
    expo: (ev) => (c) => c.map((x) => toGam(toLin(x) * Math.pow(2, ev))),
    // saturasi; skin = seberapa besar kulit dilindungi (0..1)
    sat: (s, skin) => (c) => { const l = luma(c), k = skin ? 1 + (s - 1) * (1 - skin * skinW(c)) : s; return c.map((x) => l + (x - l) * k); },
    // vibrance: menaikkan warna yang masih pucat lebih banyak daripada yang sudah jenuh
    vib: (v) => (c) => { const [h, s, val] = rgb2hsv(c); const ns = clamp(s + v * s * (1 - s) * (1 - 0.6 * skinW(c))); return hsv2rgb(h, ns, val); },
    // split toning: warna bayangan & sorotan
    split: (sh, hi, a) => (c) => { const l = clamp(luma(c)), ws = (1 - l) * (1 - l), wh = l * l; return c.map((x, i) => x + a * (sh[i] * ws + hi[i] * wh)); },
    // pudar / matte: hitam diangkat, putih diturunkan
    fade: (lift, cap) => (c) => c.map((x) => lift + clamp(x) * ((cap == null ? 1 : cap) - lift)),
    // kompresi highlight lembut di atas knee (s = kekuatan 0..1)
    roll: (knee, s) => (c) => c.map((x) => { x = clamp(x); if (x <= knee) return x; const t = x - knee; return knee + t * (1 - s * t / (2 * (1 - knee))); }),
    // angkat bayangan (gamma lokal, area gelap saja)
    shadows: (g) => (c) => c.map((x) => { x = clamp(x); const w = Math.pow(1 - x, 2); return x * (1 - w) + Math.pow(x, g) * w; }),
    // geser rona per pita warna: {h: pusat, w: lebar, to: target hue, amt, sat}
    hue: (bands) => (c) => {
      let [h, s, v] = rgb2hsv(c); const sk = skinW(c);
      for (const b of bands) {
        const d = hueDist(h, b.h); if (d >= b.w) continue;
        const w = (1 - d / b.w) * (b.skin === false ? 1 : 1 - sk);
        if (b.to != null) { let dd = b.to - h; if (dd > 0.5) dd -= 1; if (dd < -0.5) dd += 1; h += dd * (b.amt || 0.5) * w; }
        if (b.sat != null) s = clamp(s * (1 + (b.sat - 1) * w));
      }
      return hsv2rgb(h, s, v);
    },
    // batas saturasi (lampu panggung LED yang terlalu jenuh)
    satCap: (knee, amt) => (c) => { const [h, s, v] = rgb2hsv(c); if (s <= knee) return c; return hsv2rgb(h, knee + (s - knee) * (1 - amt), v); },
    // remap rentang (profil datar / log HP → normal)
    range: (lo, hi) => (c) => c.map((x) => (x - lo) / (hi - lo)),
    bw: (w) => (c) => { const l = clamp(c[0] * w[0] + c[1] * w[1] + c[2] * w[2]); return [l, l, l]; },
    tone: (t, a) => (c) => { const l = luma(c); return c.map((x, i) => x * (1 - a) + clamp(l * t[i] + (t[i] - 1) * 0.04) * a); },
    // bleach bypass: overlay luminansi di atas warna
    bleach: (a) => (c) => { const l = luma(c); return c.map((x) => { const o = x < 0.5 ? 2 * x * l : 1 - 2 * (1 - x) * (1 - l); return x + (o - x) * a; }); }
  };
  const chain = (ops) => (c) => { let x = c; for (const f of ops) x = f(x); return x.map(clamp); };

  // ---------- koleksi bawaan ----------
  // grup: natural / sinematik / kondisi / kreatif
  const P = [
    ['natural', 'Natural Bersih', 'natural', 'Warna apa adanya tapi lebih rapi: kontras halus, warna sedikit hidup, kulit terjaga, highlight lembut.',
      [OP.contrast(0.12), OP.vib(0.18), OP.sat(1.03, 1), OP.roll(0.9, 0.2)]],
    ['natural-skin', 'Kulit Natural', 'natural', 'Untuk wajah: warna kulit hangat & sehat, kemerahan berlebih diredam, latar tetap netral.',
      [OP.wb(1.025, 1, 0.975), OP.contrast(0.1), OP.hue([{ h: 0.075, w: 0.08, to: 0.07, amt: 0.4, sat: 1.06, skin: false }, { h: 0.97, w: 0.06, to: 0.02, amt: 0.35, sat: 0.92, skin: false }]), OP.sat(1.02, 1), OP.roll(0.9, 0.2)]],
    ['vivid', 'Hidup / Acara', 'natural', 'Cerah, warna kuat & segar untuk acara, pernikahan, pengajian, olahraga. Kulit tetap wajar.',
      [OP.contrast(0.22), OP.vib(0.38), OP.sat(1.08, 1), OP.wb(1.02, 1, 0.98), OP.roll(0.9, 0.3)]],
    ['broadcast', 'Aman Siaran (Rec.709)', 'natural', 'Rentang aman untuk TV/streaming: highlight & warna jenuh dijinakkan, hitam tidak pecah. Netral.',
      [OP.contrast(0.06), OP.roll(0.82, 0.45), OP.satCap(0.8, 0.5), OP.fade(0.012, 0.985)]],
    ['teal-orange', 'Sinematik Teal & Orange', 'sinematik', 'Tampilan film Hollywood: bayangan & langit kebiruan teal, kulit oranye hangat, kontras tegas.',
      [OP.contrast(0.22), OP.hue([{ h: 0.58, w: 0.2, to: 0.5, amt: 0.55, sat: 0.95 }, { h: 0.33, w: 0.12, to: 0.45, amt: 0.35, sat: 0.8 }, { h: 0.075, w: 0.07, sat: 1.12, skin: false }]),
        OP.split([-0.6, 0.15, 0.55], [0.5, 0.18, -0.45], 0.07), OP.sat(0.97, 1), OP.roll(0.84, 0.45)]],
    ['film-warm', 'Film Hangat', 'sinematik', 'Nuansa film seluloid hangat: hitam sedikit terangkat, highlight lembut, warna kalem keemasan.',
      [OP.cdl([1.04, 1.0, 0.93], [0.02, 0.014, 0.0], [1, 1, 1.03]), OP.contrast(0.18), OP.fade(0.035, 0.97), OP.sat(0.92, 0.6), OP.roll(0.8, 0.5)]],
    ['film-cool', 'Film Dingin', 'sinematik', 'Sinematik sejuk: bayangan biru, tengah sedikit sian, kesan modern & tenang.',
      [OP.cdl([0.96, 1.0, 1.05], [0.0, 0.01, 0.024], [1.02, 1, 1]), OP.contrast(0.18), OP.split([-0.3, 0.05, 0.6], [0.1, 0.05, -0.05], 0.06), OP.sat(0.9, 0.7), OP.fade(0.03, 0.98), OP.roll(0.8, 0.5)]],
    ['matte', 'Matte Pudar', 'sinematik', 'Gaya matte/pudar ala vlog & dokumenter: hitam abu lembut, kontras rendah, warna kalem.',
      [OP.contrast(0.1), OP.fade(0.075, 0.94), OP.sat(0.86, 0.6)]],
    ['moody', 'Moody Gelap', 'sinematik', 'Dramatis & gelap: tengah diturunkan, warna diredam, bayangan teal, sorotan hangat tipis.',
      [OP.expo(-0.25), OP.contrast(0.3), OP.sat(0.74, 0.7), OP.split([-0.5, 0.12, 0.45], [0.35, 0.15, -0.3], 0.06), OP.roll(0.8, 0.5)]],
    ['bleach', 'Bleach Bypass', 'sinematik', 'Kontras keras, warna pudar metalik — gaya film perang/aksi.',
      [OP.bleach(0.42), OP.sat(0.62, 0.35), OP.contrast(0.22)]],
    ['golden', 'Golden Hour', 'sinematik', 'Cahaya sore keemasan: hangat lembut di sorotan, cocok untuk outdoor & momen romantis.',
      [OP.wb(1.08, 1.02, 0.86), OP.split([0.15, 0.05, -0.1], [0.6, 0.3, -0.5], 0.05), OP.contrast(0.14), OP.sat(1.06, 0.7), OP.roll(0.85, 0.4)]],
    ['tungsten', 'Lampu Kuning (Tungsten)', 'kondisi', 'Koreksi ruangan berlampu kuning/oranye: putih kembali putih, kulit tetap hangat wajar.',
      [OP.wb(0.86, 0.98, 1.24), OP.contrast(0.08), OP.hue([{ h: 0.075, w: 0.08, sat: 0.95, skin: false }]), OP.roll(0.9, 0.2)]],
    ['fluor', 'Lampu Neon / LED (kehijauan)', 'kondisi', 'Koreksi rona hijau dari lampu neon & LED murah: kulit kembali segar, putih netral.',
      [OP.wb(1.04, 0.92, 1.02), OP.contrast(0.08), OP.hue([{ h: 0.18, w: 0.1, to: 0.12, amt: 0.3 }]), OP.roll(0.9, 0.2)]],
    ['lowlight', 'Cahaya Redup', 'kondisi', 'Ruangan gelap / malam: bayangan diangkat agar detail terlihat, tanpa membuat noise menonjol.',
      [OP.shadows(0.78), OP.contrast(0.06), OP.fade(0.012, 1), OP.sat(0.95, 0.5), OP.wb(1.02, 1, 0.98), OP.roll(0.88, 0.3)]],
    ['outdoor', 'Luar Ruangan Terik', 'kondisi', 'Siang terik: langit & highlight diselamatkan, bayangan sedikit dibuka, warna tetap segar.',
      [OP.roll(0.75, 0.5), OP.shadows(0.9), OP.contrast(0.1), OP.vib(0.15), OP.hue([{ h: 0.58, w: 0.1, sat: 1.05 }])]],
    ['stage', 'Panggung / Masjid (lampu LED)', 'kondisi', 'Lampu panggung warna-warni: merah/biru yang terlalu jenuh dijinakkan, kulit & highlight terjaga.',
      [OP.roll(0.74, 0.55), OP.satCap(0.62, 0.55), OP.sat(1.0, 1), OP.contrast(0.08)]],
    ['hp-log', 'HP Log / Datar → Normal', 'kondisi', 'Untuk kamera/HP mode Log atau profil datar (pucat): kontras & warna dikembalikan normal.',
      [OP.range(0.07, 0.9), OP.contrast(0.25), OP.sat(1.25, 0.4), OP.roll(0.86, 0.4)]],
    ['bw', 'Hitam Putih Klasik', 'kreatif', 'Hitam putih lembut dengan kurva film.',
      [OP.bw([0.2126, 0.7152, 0.0722]), OP.contrast(0.15), OP.roll(0.9, 0.3)]],
    ['bw-contrast', 'Hitam Putih Kontras', 'kreatif', 'Hitam putih tegas (filter merah): langit gelap, wajah terang — dramatis.',
      [OP.bw([0.42, 0.5, 0.08]), OP.contrast(0.45)]],
    ['sepia', 'Vintage Sepia', 'kreatif', 'Foto lama cokelat hangat dengan hitam pudar.',
      [OP.bw([0.2126, 0.7152, 0.0722]), OP.tone([1.07, 0.88, 0.66], 1), OP.fade(0.04, 0.97), OP.contrast(0.1)]]
  ];
  const PRESETS = P.map(([id, name, group, desc, ops]) => ({ id, name, group, desc, fn: chain(ops) }));
  const GROUPS = [['natural', 'Natural'], ['sinematik', 'Sinematik'], ['kondisi', 'Kondisi cahaya'], ['kreatif', 'Kreatif']];

  // ---------- tabel LUT ----------
  /** buat LUT N³ (Float32 RGB, r tercepat lalu g lalu b — sama dengan urutan .cube) */
  function build(fn, n) {
    n = n || N0; const d = new Float32Array(n * n * n * 3); let o = 0;
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
      const c = fn([r / (n - 1), g / (n - 1), b / (n - 1)]); d[o++] = c[0]; d[o++] = c[1]; d[o++] = c[2];
    }
    return { n, d };
  }
  /** baca file .cube (3D atau 1D) → LUT. Melempar Error bila tidak valid */
  function parseCube(text, name) {
    const lines = String(text || '').split(/\r?\n/);
    let n3 = 0, n1 = 0, lo = [0, 0, 0], hi = [1, 1, 1], title = '';
    const vals = [];
    for (let raw of lines) {
      const s = raw.replace(/#.*/, '').trim(); if (!s) continue;
      const m = s.split(/\s+/), k = m[0].toUpperCase();
      if (k === 'TITLE') { title = s.replace(/^TITLE\s+/i, '').replace(/^"|"$/g, ''); continue; }
      if (k === 'LUT_3D_SIZE') { n3 = parseInt(m[1], 10); continue; }
      if (k === 'LUT_1D_SIZE') { n1 = parseInt(m[1], 10); continue; }
      if (k === 'DOMAIN_MIN') { lo = m.slice(1, 4).map(Number); continue; }
      if (k === 'DOMAIN_MAX') { hi = m.slice(1, 4).map(Number); continue; }
      if (/^[A-Z_]+$/.test(k)) continue; // kata kunci lain (LUT_3D_INPUT_RANGE, dsb.)
      if (m.length >= 3) { const a = +m[0], b = +m[1], c = +m[2]; if (isFinite(a) && isFinite(b) && isFinite(c)) vals.push(a, b, c); }
    }
    if (n3) {
      if (n3 < 2 || n3 > 65) throw new Error('LUT_3D_SIZE ' + n3 + ' tidak didukung (2–65)');
      if (vals.length < n3 * n3 * n3 * 3) throw new Error('data LUT kurang (' + vals.length / 3 + ' dari ' + n3 * n3 * n3 + ' baris)');
      const d = new Float32Array(n3 * n3 * n3 * 3); for (let i = 0; i < d.length; i++) d[i] = clamp(vals[i]); // keluaran .cube 0..1 (DOMAIN hanya untuk masukan)
      // domain masukan bukan 0..1 → sampel ulang ke 0..1
      if (lo.some((x) => x !== 0) || hi.some((x) => x !== 1)) { const src = { n: n3, d }; return { n: n3, d: build((c) => sample(src, c.map((x, i) => (x - lo[i]) / (hi[i] - lo[i]))), n3).d, title: title || name }; }
      return { n: n3, d, title: title || name };
    }
    if (n1) {
      if (n1 < 2 || n1 > 65536 || vals.length < n1 * 3) throw new Error('LUT 1D tidak valid');
      const one = (x, i) => { const p = clamp((x - lo[i]) / (hi[i] - lo[i] || 1)) * (n1 - 1), a = Math.floor(p), b = Math.min(n1 - 1, a + 1), f = p - a; return vals[a * 3 + i] * (1 - f) + vals[b * 3 + i] * f; };
      const L = build((c) => c.map((x, i) => clamp(one(x, i))), N0); L.title = title || name; return L;
    }
    throw new Error('bukan file .cube (LUT_3D_SIZE tidak ada)');
  }
  /** sampel trilinear (CPU) — untuk pratinjau & uji */
  function sample(L, c) {
    const n = L.n, d = L.d, f = (x) => clamp(x) * (n - 1);
    const r = f(c[0]), g = f(c[1]), b = f(c[2]), r0 = Math.floor(r), g0 = Math.floor(g), b0 = Math.floor(b);
    const r1 = Math.min(n - 1, r0 + 1), g1 = Math.min(n - 1, g0 + 1), b1 = Math.min(n - 1, b0 + 1), fr = r - r0, fg = g - g0, fb = b - b0;
    const at = (ri, gi, bi, k) => d[((bi * n + gi) * n + ri) * 3 + k];
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const c00 = at(r0, g0, b0, k) * (1 - fr) + at(r1, g0, b0, k) * fr, c10 = at(r0, g1, b0, k) * (1 - fr) + at(r1, g1, b0, k) * fr;
      const c01 = at(r0, g0, b1, k) * (1 - fr) + at(r1, g0, b1, k) * fr, c11 = at(r0, g1, b1, k) * (1 - fr) + at(r1, g1, b1, k) * fr;
      out[k] = (c00 * (1 - fg) + c10 * fg) * (1 - fb) + (c01 * (1 - fg) + c11 * fg) * fb;
    }
    return out;
  }
  /** WebGL1 (tanpa tekstur 3D): irisan biru berjejer → lebar N·N, tinggi N, RGBA8 */
  function pack2D(L) {
    const n = L.n, d = L.d, o = new Uint8Array(n * n * n * 4);
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
      const s = ((b * n + g) * n + r) * 3, t = (g * n * n + b * n + r) * 4;
      o[t] = Math.round(d[s] * 255); o[t + 1] = Math.round(d[s + 1] * 255); o[t + 2] = Math.round(d[s + 2] * 255); o[t + 3] = 255;
    }
    return o;
  }
  /** mesin native (Texture3D R16G16B16A16_UNORM): urutan r, g, b seperti .cube */
  function pack16(L) {
    const n = L.n, d = L.d, o = new Uint16Array(n * n * n * 4);
    for (let i = 0, j = 0; i < d.length; i += 3, j += 4) { o[j] = Math.round(d[i] * 65535); o[j + 1] = Math.round(d[i + 1] * 65535); o[j + 2] = Math.round(d[i + 2] * 65535); o[j + 3] = 65535; }
    return o;
  }

  // ---------- LUT milik input ----------
  const cache = new Map(); // kunci → LUT
  let verSeq = 0;
  const custom = new Map(); // 'file:…' → LUT hasil impor
  const tried = new Set(); // LUT impor yang sudah dicoba dibaca ulang dari berkasnya
  const keyOf = (inp) => { const c = inp && inp.cc; return c && c.lut && (c.lutAmt == null || c.lutAmt > 0.001) ? String(c.lut) : ''; };
  function put(key, L) { L.key = key; L.ver = ++verSeq; cache.set(key, L); return L; }
  function get(key) {
    if (!key) return null;
    if (cache.has(key)) return cache.get(key);
    const p = PRESETS.find((x) => x.id === key);
    if (p) return put(key, build(p.fn, N0));
    if (custom.has(key)) return put(key, custom.get(key));
    if (/^file:/.test(key)) { // sesi dibuka ulang: salinan ringkas di sesi dipakai segera, berkas aslinya dibaca ulang (presisi penuh)
      const inp = ((KM.state && KM.state.inputs) || []).find((i) => i.cc && i.cc.lut === key);
      const c = inp && inp.cc; if (!c) return null;
      if (!tried.has(key)) { tried.add(key); restore(inp); }
      if (c.lutData) { try { const L = unpack(c.lutData); custom.set(key, L); return put(key, L); } catch (e) { console.warn('[lut] salinan LUT rusak', e); } }
    }
    return null;
  }
  // salinan ringkas LUT impor di dalam sesi (17³ RGB 8-bit, ±20 KB) → sesi tetap berwarna sama di PC lain / bila file .cube dipindah
  const CN = 17;
  function packSmall(L) {
    const b = new Uint8Array(CN * CN * CN * 3); let o = 0;
    for (let z = 0; z < CN; z++) for (let y = 0; y < CN; y++) for (let x = 0; x < CN; x++) { const c = sample(L, [x / (CN - 1), y / (CN - 1), z / (CN - 1)]); b[o++] = Math.round(c[0] * 255); b[o++] = Math.round(c[1] * 255); b[o++] = Math.round(c[2] * 255); }
    let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return CN + ':' + btoa(s);
  }
  function unpack(str) {
    const i = str.indexOf(':'), n = parseInt(str.slice(0, i), 10), bin = atob(str.slice(i + 1));
    if (!(n >= 2 && n <= 65) || bin.length < n * n * n * 3) throw new Error('ukuran');
    const d = new Float32Array(n * n * n * 3); for (let k = 0; k < d.length; k++) d[k] = bin.charCodeAt(k) / 255;
    return { n, d };
  }
  /** impor file .cube (objek File / {path,name}) → jadi LUT input */
  async function importCube(inp, file) {
    let text = '';
    if (file && file.path && KM.isElectron) text = String(await window.klm.invoke('file:read-text', file.path) || '');
    else if (file && typeof file.text === 'function') text = await file.text();
    const name = String((file && (file.name || file.path)) || 'LUT').split(/[\\/]/).pop().replace(/\.cube$/i, '');
    const L = parseCube(text, name);
    let h = 0; for (let i = 0; i < text.length; i += 7) h = (h * 31 + text.charCodeAt(i)) | 0;
    const key = 'file:' + name.replace(/[^\w.-]/g, '_').slice(0, 40) + ':' + (h >>> 0).toString(36);
    custom.set(key, L); cache.delete(key); tried.add(key);
    const c = inp.cc || (inp.cc = {});
    c.lut = key; c.lutName = L.title || name; if (c.lutAmt == null) c.lutAmt = 1; c.on = true;
    c.lutPath = KM.isElectron && file && file.path ? file.path : '';
    c.lutData = packSmall(L);
    KM.changed('input');
    return L;
  }
  async function restore(inp) {
    const c = inp && inp.cc; if (!c || !c.lut || !c.lutPath || !KM.isElectron) return;
    try {
      if (!(await window.klm.invoke('file:exists', c.lutPath))) return; // tidak ada → salinan ringkas di sesi yang dipakai
      const L = parseCube(String(await window.klm.invoke('file:read-text', c.lutPath) || ''), c.lutName);
      custom.set(c.lut, L); put(c.lut, L); KM.changed('input');
    } catch (e) { console.warn('[lut] ' + (c.lutName || c.lutPath) + ': ' + e.message); }
  }
  /** pratinjau kecil: kanvas sumber (sudah berukuran w×h) → kanvas baru dengan tampilan LUT (CPU, langsung dari resep preset) */
  function preview(src, key, w, h) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const x = cv.getContext('2d', { willReadFrequently: true });
    try { x.drawImage(src, 0, 0, w, h); } catch (e) { return cv; }
    if (!key) return cv;
    const p = PRESETS.find((q) => q.id === key), L = p ? null : get(key);
    const f = p ? p.fn : L ? (c) => sample(L, c) : null; if (!f) return cv;
    const im = x.getImageData(0, 0, w, h), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const o = f([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]); d[i] = o[0] * 255; d[i + 1] = o[1] * 255; d[i + 2] = o[2] * 255; }
    x.putImageData(im, 0, 0);
    return cv;
  }
  /** adegan contoh (langit, kulit, daun, bar warna, gradasi abu) untuk pratinjau saat input belum punya gambar */
  function scene(w, h) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const x = cv.getContext('2d'), im = x.createImageData(w, h), d = im.data;
    const pal = [[0.8, 0.1, 0.1], [0.95, 0.6, 0.1], [0.9, 0.85, 0.2], [0.2, 0.6, 0.25], [0.1, 0.5, 0.7], [0.2, 0.2, 0.75], [0.6, 0.2, 0.6], [0.95, 0.95, 0.95]];
    for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) {
      const u = X / w, v = y / h, dx = (u - 0.62) / 0.15, dy = (v - 0.42) / 0.3, r = dx * dx + dy * dy;
      let c;
      if (v > 0.88) c = [u, u, u];
      else if (v > 0.76) c = pal[Math.min(7, Math.floor(u * 8))];
      else if (r < 1) { const sh = 0.75 + 0.25 * (1 - r) - 0.15 * dx; c = [0.92 * sh, 0.68 * sh, 0.56 * sh]; }
      else if (v < 0.35) c = [0.45 + 0.3 * v, 0.62 + 0.2 * v, 0.92];
      else c = [0.18 + 0.1 * Math.sin(X * 0.7), 0.35 + 0.12 * Math.sin(X * 0.3 + y), 0.12];
      const o = (y * w + X) * 4; d[o] = c[0] * 255; d[o + 1] = c[1] * 255; d[o + 2] = c[2] * 255; d[o + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    return cv;
  }
  // gain white balance (ruang linear) dari suhu & tint −100..100, luma dijaga — dipakai JS & native
  function wbGains(temp, tint) {
    const t = (temp || 0) / 100, g = (tint || 0) / 100;
    const r = 1 + 0.32 * t, b = 1 - 0.32 * t, gg = 1 - 0.22 * g, n = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    return [r / n, gg / n, b / n];
  }
  /** input butuh pemrosesan warna lanjutan (LUT / ketajaman / eksposur / white balance)? */
  const advanced = (inp) => { const c = inp && inp.cc; return !!(c && (keyOf(inp) || (c.sharp || 0) > 0.001 || Math.abs(c.exp || 0) > 0.001 || Math.abs(c.temp || 0) > 0.5 || Math.abs(c.tint || 0) > 0.5)); };

  KM.lut = { PRESETS, GROUPS, build, parseCube, sample, pack2D, pack16, packSmall, unpack, get, keyOf, importCube, restore, preview, scene, wbGains, advanced, N: N0,
    name: (key, inp) => { const p = PRESETS.find((x) => x.id === key); return p ? p.name : (inp && inp.cc && inp.cc.lutName) || String(key || '').replace(/^file:/, '').split(/[\\/]/).pop(); } };
})(window.KM);
