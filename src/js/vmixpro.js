/* KLM — fitur kelas vMix Pro (KLM Native M5)
 *  - Mix input: Program kedua (punya Preview/Program, Cut & Fade sendiri) — bisa direkam ISO, ditayangkan di monitor lain, dipakai di layer
 *  - Data Source: CSV / Excel(CSV) / Google Sheets / JSON / RSS → mengisi field Title, baris maju manual / otomatis
 *  - Input PDF & PowerPoint (slide) — halaman berikut/sebelum lewat tombol, shortcut, API NextItem / PreviousItem
 *  - Telestrator: coret-coret langsung di monitor Program (input "Gambar / Telestrator" dipasang di Overlay)
 * Semua digambar mesin native bila aktif (Mix = komposisi mesin; PDF & Telestrator = kanvas transparan yang dikirim saat berubah). */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state, T = KM.inputTypes;
  const HP = () => KM.dialogs.helpers;
  const now = () => KM.now();

  // =====================================================================================================
  // MIX INPUT
  // =====================================================================================================
  const MX = KM.mix = {};
  /** keadaan Mix: { from, to, k } — from = Program Mix, to = tujuan transisi (k 0..1) */
  MX.state = function (inp) {
    const tr = inp.rt.mt;
    if (tr) {
      const k = tr.dur > 0 ? KM.clamp((now() - tr.t0) / tr.dur, 0, 1) : 1;
      if (k >= 1) { inp.opts.pvw = inp.opts.pgm; inp.opts.pgm = tr.to; inp.rt.mt = null; KM.changed('input'); return { from: tr.to, to: '', k: 0 }; }
      return { from: tr.from, to: tr.to, k };
    }
    return { from: inp.opts.pgm || '', to: '', k: 0 };
  };
  const okSrc = (mix, id) => { const i = KM.getInput(id); return !!(i && i.id !== mix.id && i.type !== 'mix' && !(KM.inputTypes[i.type] || {}).noVideo); };
  MX.setPreview = (mix, key) => { const i = KM.getInput(key); if (!i || !okSrc(mix, i.id)) return false; mix.opts.pvw = i.id; KM.changed('input'); return true; };
  /** Preview Mix → Program Mix (cut / fade) */
  MX.take = function (mix, kind, dur, key) {
    if (key != null && key !== '') { const i = KM.getInput(key); if (!i || !okSrc(mix, i.id)) return false; mix.opts.pvw = i.id; }
    const to = mix.opts.pvw; if (!to || to === mix.opts.pgm) return false;
    if (mix.rt.mt) { MX.state(mix); mix.rt.mt = null; }
    if (kind === 'cut' || !(dur > 0)) { mix.opts.pvw = mix.opts.pgm; mix.opts.pgm = to; }
    else mix.rt.mt = { from: mix.opts.pgm, to, t0: now(), dur };
    KM.changed('input'); return true;
  };
  KM.on('frame', () => { for (const i of S.inputs) if (i.type === 'mix' && i.rt.mt) MX.state(i); }); // transisi selesai walau tidak sedang digambar

  T.mix = {
    label: 'Mix (Program kedua)', icon: '🎛️',
    create(inp) {
      inp.opts = Object.assign({ pgm: '', pvw: '', dur: 500 }, inp.opts);
      inp.rt.canvas = document.createElement('canvas'); inp.rt.c2 = document.createElement('canvas'); inp.rt.ready = true;
      if (!inp.opts.pgm) { const f = S.inputs.find((i) => okSrc(inp, i.id)); if (f) inp.opts.pgm = f.id; }
    },
    source(inp) {
      const rt = inp.rt, W = KM.settings.width, H = KM.settings.height, c = rt.canvas;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; rt.c2.width = W; rt.c2.height = H; }
      if (rt.busy) return { src: c, w: W, h: H };
      rt.busy = true;
      try {
        const g = c.getContext('2d'), t = MX.state(inp);
        g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
        if (okSrc(inp, t.from)) KM.engine.drawInputRect(g, KM.getInput(t.from), 0, 0, W, H, 1);
        if (t.to && t.k > 0 && okSrc(inp, t.to)) {
          const g2 = rt.c2.getContext('2d'); g2.globalAlpha = 1; g2.fillStyle = '#000'; g2.fillRect(0, 0, W, H);
          KM.engine.drawInputRect(g2, KM.getInput(t.to), 0, 0, W, H, 1);
          g.globalAlpha = t.k; g.drawImage(rt.c2, 0, 0); g.globalAlpha = 1;
        }
      } catch (e) {} finally { rt.busy = false; }
      return { src: c, w: W, h: H };
    },
    liveRefs: (inp) => { const t = MX.state(inp); return [t.from, t.to].filter(Boolean); },
    settings(inp) {
      const box = h('div.sec');
      const draw = () => {
        const o = inp.opts, list = S.inputs.filter((i) => okSrc(inp, i.id));
        const btn = (i, which) => h('button.btn.sm' + ((which === 'pgm' ? o.pgm : o.pvw) === i.id ? (which === 'pgm' ? '.red' : '.pri') : ''), {
          title: which === 'pgm' ? 'Langsung ke Program Mix (cut)' : 'Pilih ke Preview Mix',
          onclick: () => { if (which === 'pgm') MX.take(inp, 'cut', 0, i.id); else MX.setPreview(inp, i.id); draw(); }
        }, KM.inputNum(i) + '. ' + i.title);
        box.replaceChildren(h('h4', '🎛️ Mix — Program kedua'),
          h('p.muted', 'Mix punya Preview & Program sendiri, terpisah dari Program utama. Pakai untuk: layar panggung/LED berbeda dengan siaran, rekam ISO (MultiCorder), monitor luar, atau sebagai layer di input lain.'),
          h('div.row', h('label', 'Preview Mix'), h('div.row', { style: { flexWrap: 'wrap', gap: '4px' } }, list.map((i) => btn(i, 'pvw')))),
          h('div.row', h('label', 'Program Mix'), h('div.row', { style: { flexWrap: 'wrap', gap: '4px' } }, list.map((i) => btn(i, 'pgm')))),
          h('div.row', h('button.btn.red', { onclick: () => { MX.take(inp, 'cut'); draw(); } }, 'CUT'),
            h('button.btn.pri', { onclick: () => { MX.take(inp, 'fade', +o.dur || 500); setTimeout(draw, (+o.dur || 500) + 60); } }, 'FADE'),
            h('label', 'Durasi'), h('input', { type: 'number', min: 0, max: 5000, step: 50, value: o.dur, style: { width: '80px' }, onchange: (e) => { o.dur = +e.target.value || 0; } }), h('span.muted', 'ms')),
          h('p.muted', 'Shortcut / API: MixCut, MixFade, MixPreview (Input = Mix ini, Value = input sumber).'));
      };
      draw(); return box;
    }
  };

  // =====================================================================================================
  // VIDEO DELAY (KLM Native N3) — input lain ditunda N detik (mis. siaran dengan jeda sensor, lip-sync kamera nirkabel lambat).
  // Mesin native: penyangga tekstur GPU (selalu menyimpan walau tidak tampil). Tanpa mesin: penyangga gambar kecil di KLM.
  // =====================================================================================================
  const dlyOk = (inp, id) => { const i = KM.getInput(id); return !!(i && i.id !== inp.id && i.type !== 'delay' && !(KM.inputTypes[i.type] || {}).noVideo); };
  T.delay = {
    label: 'Video Delay', icon: '⏱️',
    create(inp) {
      inp.opts = Object.assign({ src: '', ms: 3000 }, inp.opts);
      if (!inp.opts.src) { const f = S.inputs.find((i) => dlyOk(inp, i.id) && ['camera', 'klmcam', 'call', 'stream'].includes(i.type)) || S.inputs.find((i) => dlyOk(inp, i.id)); if (f) inp.opts.src = f.id; }
      inp.rt.ring = []; inp.rt.cap = document.createElement('canvas'); inp.rt.ready = true;
    },
    source(inp) {
      const ring = inp.rt.ring, now = KM.now(), ms = +inp.opts.ms || 3000;
      let pick = null; for (let i = ring.length - 1; i >= 0; i--) if (ring[i].t <= now - ms) { pick = ring[i]; break; }
      return pick ? { src: pick.bmp, w: pick.bmp.width, h: pick.bmp.height } : KM.placeholder(inp, '⏱️ ' + inp.title, 'Menunda ' + (ms / 1000).toFixed(1) + ' dtk…');
    },
    liveRefs: (inp) => [inp.opts.src].filter(Boolean),
    settings(inp) {
      const { sel, row } = HP(), o = inp.opts;
      return h('div.sec', h('h4', '⏱️ Video Delay'),
        h('p.muted', 'Menampilkan input lain dengan jeda waktu: jeda sensor siaran, menyamakan kamera nirkabel/HP yang lambat, atau tayangan ulang otomatis. Mesin native menyimpan di GPU (±512 MB; tunda panjang disimpan lebih kecil/jarang).'),
        row('Sumber', sel(S.inputs.filter((i) => dlyOk(inp, i.id)).map((i) => [i.id, KM.inputNum(i) + '. ' + i.title]), o.src, (v) => { o.src = v; inp.rt.ring.forEach((f) => { try { f.bmp.close(); } catch (e) {} }); inp.rt.ring = []; KM.changed('input'); })),
        row('Tunda', h('input', { type: 'number', min: 0.1, max: 120, step: 0.1, value: (o.ms / 1000).toFixed(1), style: { width: '90px' }, onchange: (e) => { o.ms = Math.round(KM.clamp(+e.target.value || 3, 0.1, 120) * 1000); KM.changed('input'); } }), h('span.muted', 'detik (0,1–120)')));
    }
  };
  // jalur KLM (mesin native mati): simpan gambar kecil tiap frame
  KM.on('frame', () => {
    const N = KM.nengine, natOn = N && N.state === 'ready';
    for (const inp of S.inputs) {
      if (inp.type !== 'delay') continue;
      const rt = inp.rt; if (natOn) { if (rt.ring.length) { rt.ring.forEach((f) => { try { f.bmp.close(); } catch (e) {} }); rt.ring = []; } continue; }
      const src = KM.getInput(inp.opts.src); if (!src || !dlyOk(inp, src.id) || rt.busy) continue;
      const now = KM.now(), ms = +inp.opts.ms || 3000, maxN = 360, gap = Math.max(1000 / KM.settings.fps, (ms + 500) / maxN);
      if (now - (rt.lastCap || 0) < gap) continue; rt.lastCap = now;
      const c = rt.cap, w = 640, hh = Math.round(640 * KM.settings.height / KM.settings.width); if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
      const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, w, hh);
      try { KM.engine.drawInputRect(g, src, 0, 0, w, hh, 1); } catch (e) { continue; }
      rt.busy = true;
      createImageBitmap(c).then((bmp) => { rt.busy = false; rt.ring.push({ t: now, bmp }); while (rt.ring.length > 2 && rt.ring[1].t <= KM.now() - ms - 200) { try { rt.ring.shift().bmp.close(); } catch (e) {} } while (rt.ring.length > maxN) { try { rt.ring.shift().bmp.close(); } catch (e) {} } }).catch(() => { rt.busy = false; });
    }
  });

  // =====================================================================================================
  // TELESTRATOR (input "Gambar")
  // =====================================================================================================
  const TL = KM.tele = { on: false, color: '#ff2d2d', size: 6, target: null };
  function drawStrokes(inp) {
    const rt = inp.rt, W = KM.settings.width, H = KM.settings.height, c = rt.canvas;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d'); g.clearRect(0, 0, W, H); g.lineCap = 'round'; g.lineJoin = 'round';
    const k = H / 1080;
    for (const s of inp.opts.strokes) {
      if (!s.p || !s.p.length) continue;
      g.strokeStyle = s.c; g.lineWidth = Math.max(1, s.w * k); g.beginPath();
      g.moveTo(s.p[0][0] * W, s.p[0][1] * H);
      if (s.p.length === 1) g.lineTo(s.p[0][0] * W + 0.1, s.p[0][1] * H);
      for (let i = 1; i < s.p.length; i++) g.lineTo(s.p[i][0] * W, s.p[i][1] * H);
      g.stroke();
    }
  }
  T.draw = {
    label: 'Gambar / Telestrator', icon: '✏️',
    create(inp) {
      inp.opts = Object.assign({ strokes: [] }, inp.opts);
      inp.rt.canvas = document.createElement('canvas'); inp.rt.ready = true; drawStrokes(inp);
    },
    source: (inp) => ({ src: inp.rt.canvas, w: inp.rt.canvas.width, h: inp.rt.canvas.height }),
    settings(inp) {
      const box = h('div.sec');
      const draw = () => {
        const on = TL.on && TL.target === inp.id;
        box.replaceChildren(h('h4', '✏️ Telestrator'),
          h('p.muted', 'Pasang input ini di Overlay (mis. Overlay 4) agar tampil di atas Program, lalu nyalakan mode gambar dan coret langsung di monitor Program dengan mouse / pena.'),
          h('div.row', h('button.btn' + (on ? '.red' : '.pri'), { onclick: () => { TL.set(!on, inp); draw(); } }, on ? '■ Selesai menggambar' : '✏️ Mulai menggambar di Program'),
            h('button.btn', { onclick: () => { TL.overlay(inp); } }, 'Tampilkan di Overlay 4')),
          h('div.row', h('label', 'Warna'), ...['#ff2d2d', '#ffd400', '#22c55e', '#3d8bff', '#ffffff', '#000000'].map((c) => h('button.btn.sm', { style: { background: c, width: '28px', outline: TL.color === c ? '2px solid var(--tx)' : '' }, onclick: () => { TL.color = c; draw(); } }, ' ')),
            h('input', { type: 'color', value: TL.color, oninput: (e) => { TL.color = e.target.value; } })),
          h('div.row', h('label', 'Tebal'), h('input', { type: 'range', min: 2, max: 40, value: TL.size, oninput: (e) => { TL.size = +e.target.value; } })),
          h('div.row', h('button.btn', { onclick: () => TL.undo(inp) }, '↶ Batalkan coretan'), h('button.btn', { onclick: () => TL.clear(inp) }, '🧹 Hapus semua')),
          h('p.muted', 'Shortcut / API: TelestratorOn, TelestratorOff, TelestratorClear, TelestratorUndo.'));
      };
      draw(); return box;
    }
  };
  const teleInp = () => KM.getInput(TL.target) || S.inputs.find((i) => i.type === 'draw');
  TL.changed = (inp) => { drawStrokes(inp); KM.changed('title'); };
  TL.undo = (inp) => { inp = inp || teleInp(); if (!inp) return; inp.opts.strokes.pop(); TL.changed(inp); };
  TL.clear = (inp) => { inp = inp || teleInp(); if (!inp) return; inp.opts.strokes = []; TL.changed(inp); };
  TL.overlay = (inp) => { inp = inp || teleInp(); if (!inp) return; if (!S.overlays[3] || S.overlays[3].inputId !== inp.id || S.overlays[3].phase === 'off') KM.engine.overlay(3, inp.id, 'in'); };
  TL.set = function (on, inp) {
    inp = inp || teleInp();
    if (on && !inp) inp = KM.inputs.create('draw', { title: 'Telestrator' });
    TL.on = !!on && !!inp; TL.target = inp ? inp.id : null;
    if (TL.on) TL.overlay(inp);
    const N = KM.nengine; if (N && N.teleMode) N.teleMode(TL.on);
    document.body.classList.toggle('tele-on', TL.on);
    KM.toast(TL.on ? '✏️ Mode gambar: coret di monitor Program (klik tombol lagi / Esc untuk selesai)' : 'Mode gambar selesai', 'info', 3000);
    KM.changed('input');
  };
  // titik dari monitor Program (fx, fy = 0..1): mesin native (tdown/tmove/tup) atau kanvas Program KLM
  TL.down = (fx, fy) => { const inp = TL.on && teleInp(); if (!inp) return; TL.cur = { c: TL.color, w: TL.size, p: [[fx, fy]] }; inp.opts.strokes.push(TL.cur); if (inp.opts.strokes.length > 400) inp.opts.strokes.shift(); TL.changed(inp); };
  TL.move = (fx, fy) => { const inp = TL.on && teleInp(); if (!inp || !TL.cur) return; const p = TL.cur.p, l = p[p.length - 1]; if (Math.abs(l[0] - fx) + Math.abs(l[1] - fy) < 0.0015) return; p.push([fx, fy]); TL.changed(inp); };
  TL.up = () => { TL.cur = null; };
  // jalur KLM (monitor Program tidak native): pena / mouse di kanvas Program
  document.addEventListener('pointerdown', (e) => {
    if (!TL.on || !e.target || e.target.id !== 'pgm') return;
    const r = e.target.getBoundingClientRect(); e.preventDefault(); e.stopPropagation();
    TL.down((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    const mv = (ev) => TL.move((ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height);
    const up = () => { TL.up(); window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); };
    window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
  }, true);
  document.addEventListener('keydown', (e) => { if (TL.on && e.key === 'Escape') TL.set(false); });

  // =====================================================================================================
  // PDF / POWERPOINT
  // =====================================================================================================
  let pdfLib = null;
  async function pdfjs() {
    if (!pdfLib) pdfLib = import('/src/vendor/pdfjs/pdf.min.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = '/src/vendor/pdfjs/pdf.worker.min.mjs'; return m; });
    return pdfLib;
  }
  async function pdfOpen(inp) {
    const o = inp.opts, rt = inp.rt;
    try {
      let file = o.path, url = o.url;
      if (/\.(pptx?|ppsx?|odp)$/i.test(file || url || '')) {
        if (!KM.isElectron || !file) throw new Error('PowerPoint hanya bisa di KLM versi PC — atau simpan sebagai PDF');
        rt.err = 'Mengubah PowerPoint ke PDF…'; KM.changed('input');
        file = await window.klm.invoke('doc:ppt2pdf', file); url = KM.fileUrl(file);
      }
      const lib = await pdfjs();
      rt.doc = await lib.getDocument({ url: url || KM.fileUrl(file), isEvalSupported: false }).promise;
      o.pages = rt.doc.numPages; rt.err = '';
      o.page = KM.clamp(o.page || 1, 1, o.pages);
      await pdfRender(inp);
    } catch (e) { rt.err = 'PDF gagal: ' + (e.message || e); KM.changed('input'); }
  }
  async function pdfRender(inp) {
    const rt = inp.rt, o = inp.opts; if (!rt.doc) return;
    const seq = (rt.seq = (rt.seq || 0) + 1);
    const page = await rt.doc.getPage(o.page);
    const W = KM.settings.width, H = KM.settings.height, vp0 = page.getViewport({ scale: 1 });
    const sc = Math.min(W / vp0.width, H / vp0.height), vp = page.getViewport({ scale: sc });
    const off = document.createElement('canvas'); off.width = Math.ceil(vp.width); off.height = Math.ceil(vp.height);
    await page.render({ canvasContext: off.getContext('2d'), viewport: vp, canvas: off }).promise;
    if (seq !== rt.seq) return; // halaman sudah diganti lagi
    const c = rt.canvas; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d'); g.fillStyle = o.bg || '#000000'; g.fillRect(0, 0, W, H);
    g.drawImage(off, Math.round((W - off.width) / 2), Math.round((H - off.height) / 2));
    rt.ready = true; KM.changed('title'); KM.changed('input');
  }
  const pdfGo = (inp, n) => { const o = inp.opts; if (!o.pages) return false; const p = KM.clamp(n, 1, o.pages); if (p === o.page) return false; o.page = p; pdfRender(inp); return true; };
  T.pdf = {
    label: 'PDF / PowerPoint (slide)', icon: '📑',
    create(inp) {
      inp.opts = Object.assign({ path: '', url: '', page: 1, pages: 0, bg: '#000000' }, inp.opts);
      inp.rt.canvas = document.createElement('canvas'); inp.rt.canvas.width = KM.settings.width; inp.rt.canvas.height = KM.settings.height;
      pdfOpen(inp);
    },
    source: (inp) => (inp.rt.doc ? { src: inp.rt.canvas, w: inp.rt.canvas.width, h: inp.rt.canvas.height } : KM.placeholder(inp, '📑 ' + inp.title, inp.rt.err || 'Membuka dokumen…')),
    next: (inp) => pdfGo(inp, inp.opts.page + 1),
    prev: (inp) => pdfGo(inp, inp.opts.page - 1),
    go: (inp, n) => pdfGo(inp, n),
    addForm(form) {
      let f = null; const nm = h('span.muted', 'Belum ada file');
      form.append(h('div.sec', h('h4', '📑 PDF / PowerPoint'),
        h('p', 'Slide presentasi sebagai input. PDF langsung; PowerPoint (.pptx) diubah ke PDF otomatis bila Microsoft PowerPoint atau LibreOffice terpasang.'),
        h('div.row', h('button.btn.pri', { onclick: async () => { const l = await KM.pickFiles('.pdf,.ppt,.pptx,.pps,.ppsx,.odp', false); if (l[0]) { f = l[0]; nm.textContent = f.name; } } }, '📂 Pilih file'), nm),
        h('p.muted', 'Ganti halaman: tombol ◀ ▶ di pengaturan input, shortcut NextItem / PreviousItem, atau Stream Deck.')));
      return () => { if (!f) { KM.toast('Pilih file PDF / PowerPoint dulu'); return false; } KM.inputs.create('pdf', { title: f.name.replace(/\.[^.]+$/, ''), opts: { path: f.path, url: f.url } }); };
    },
    settings(inp) {
      const box = h('div.sec');
      const draw = () => {
        const o = inp.opts;
        box.replaceChildren(h('h4', '📑 Slide'),
          h('div.row', h('button.btn', { onclick: () => { pdfGo(inp, 1); draw(); } }, '⏮'), h('button.btn', { onclick: () => { T.pdf.prev(inp); draw(); } }, '◀'),
            h('b', ' ' + (o.pages ? o.page + ' / ' + o.pages : '…') + ' '), h('button.btn', { onclick: () => { T.pdf.next(inp); draw(); } }, '▶'), h('button.btn', { onclick: () => { pdfGo(inp, o.pages); draw(); } }, '⏭')),
          h('div.row', h('label', 'Warna latar'), h('input', { type: 'color', value: o.bg || '#000000', oninput: (e) => { o.bg = e.target.value; pdfRender(inp); } })),
          inp.rt.err ? h('p.muted', inp.rt.err) : null);
      };
      draw(); return box;
    }
  };

  // =====================================================================================================
  // DATA SOURCE
  // =====================================================================================================
  const DS = KM.ds = {};
  const list = () => KM.settings.dataSources || (KM.settings.dataSources = []);
  DS.list = list;
  /** CSV (pemisah , ; atau tab — dideteksi), tanda kutip ganda, baris baru di dalam kutip */
  DS.parseCSV = function (text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/)[0] || '', cnt = (ch) => first.split(ch).length;
    const sep = cnt('\t') > cnt(',') && cnt('\t') > cnt(';') ? '\t' : cnt(';') > cnt(',') ? ';' : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"' && cell === '') q = true;
      else if (ch === sep) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
      else cell += ch;
    }
    row.push(cell); if (row.some((x) => x !== '')) rows.push(row);
    if (!rows.length) return { cols: [], rows: [] };
    const cols = rows[0].map((c, i) => String(c).trim() || 'Kolom ' + (i + 1));
    return { cols, rows: rows.slice(1).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] == null ? '' : String(r[i])]))) };
  };
  /** JSON: larik objek, atau objek berisi larik (jalur "a.b" opsional) */
  DS.parseJSON = function (text, pathStr) {
    let d = JSON.parse(text);
    if (pathStr) for (const k of String(pathStr).split('.').filter(Boolean)) d = d == null ? d : d[k];
    if (!Array.isArray(d)) { const arr = d && typeof d === 'object' ? Object.values(d).find((v) => Array.isArray(v)) : null; d = arr || (d && typeof d === 'object' ? [d] : []); }
    const flat = (o, pre, out) => { for (const [k, v] of Object.entries(o || {})) { if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, pre + k + '.', out); else out[pre + k] = Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v); } return out; };
    const rows = d.map((x) => (x && typeof x === 'object' ? flat(x, '', {}) : { nilai: String(x) }));
    const cols = []; rows.forEach((r) => Object.keys(r).forEach((k) => { if (!cols.includes(k)) cols.push(k); }));
    return { cols, rows };
  };
  /** RSS / Atom → judul, isi, tanggal, tautan */
  DS.parseRSS = function (text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    const items = [...doc.querySelectorAll('item, entry')];
    const tx = (el, sel) => { const n = el.querySelector(sel); if (!n) return ''; const t = n.textContent || n.getAttribute('href') || ''; return t.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); };
    const rows = items.map((it) => ({ judul: tx(it, 'title'), isi: tx(it, 'description, summary, content'), tanggal: tx(it, 'pubDate, updated, published'), tautan: tx(it, 'link') }));
    return { cols: ['judul', 'isi', 'tanggal', 'tautan'], rows };
  };
  /** alamat Google Sheets biasa → alamat ekspor CSV (sheet harus "siapa saja yang punya link dapat melihat") */
  DS.gsheetUrl = function (u) {
    const m = /docs\.google\.com\/spreadsheets\/d\/([\w-]+)/.exec(u || ''); if (!m) return u;
    if (/\/pub\?|output=csv|format=csv/.test(u)) return u;
    const g = /[#&?]gid=(\d+)/.exec(u); return 'https://docs.google.com/spreadsheets/d/' + m[1] + '/export?format=csv' + (g ? '&gid=' + g[1] : '');
  };
  async function getText(src) {
    if (src.kind === 'file') { if (!KM.isElectron) throw new Error('file lokal hanya di KLM versi PC'); return await window.klm.invoke('file:read-text', src.url); }
    const url = src.kind === 'gsheet' ? DS.gsheetUrl(src.url) : src.url;
    if (KM.isElectron) return (await window.klm.invoke('net:get-text', url)).text;
    const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text();
  }
  const rtData = new Map(); // id sumber → { cols, rows, err, at }
  DS.data = (src) => rtData.get(src.id) || { cols: [], rows: [], err: '', at: 0 };
  DS.load = async function (src) {
    const d = { cols: [], rows: [], err: '', at: Date.now() };
    try {
      const text = await getText(src);
      const fmt = src.kind === 'rss' ? 'rss' : src.kind === 'json' ? 'json' : src.kind === 'gsheet' ? 'csv' : /\.json($|\?)/i.test(src.url) ? 'json' : /^\s*[[{]/.test(text) ? 'json' : /^\s*<\?xml|<rss|<feed/i.test(text) ? 'rss' : 'csv';
      Object.assign(d, fmt === 'json' ? DS.parseJSON(text, src.path) : fmt === 'rss' ? DS.parseRSS(text) : DS.parseCSV(text));
    } catch (e) { d.err = e.message || String(e); }
    rtData.set(src.id, d);
    src.row = d.rows.length ? KM.clamp(src.row || 0, 0, d.rows.length - 1) : 0;
    DS.apply(src); KM.changed('ds');
    return d;
  };
  /** baris aktif → field Title yang diikat */
  DS.apply = function (src) {
    const d = DS.data(src), r = d.rows[src.row || 0]; if (!r) return;
    for (const b of src.binds || []) { const inp = KM.getInput(b.input); if (inp && inp.type === 'title' && b.col in r) KM.titles.setField(inp, b.field, r[b.col]); }
  };
  DS.select = (src, n) => { const d = DS.data(src); if (!d.rows.length) return false; src.row = ((n % d.rows.length) + d.rows.length) % d.rows.length; DS.apply(src); KM.saveSettings(); KM.changed('ds'); return true; };
  DS.next = (src) => DS.select(src, (src.row || 0) + 1);
  DS.prev = (src) => DS.select(src, (src.row || 0) - 1);
  DS.find = (key) => { const L = list(); if (key == null || key === '') return L[0]; return L.find((s) => s.id === key || s.name.toLowerCase() === String(key).toLowerCase()) || L[+key - 1]; };
  // baris maju otomatis & muat ulang berkala
  setInterval(() => {
    const t = Date.now();
    for (const s of list()) {
      if (s.auto > 0 && t - (s.autoAt || 0) >= s.auto * 1000) { s.autoAt = t; DS.next(s); }
      if (s.refresh > 0 && t - (DS.data(s).at || 0) >= s.refresh * 1000) DS.load(s);
    }
  }, 500);
  setTimeout(() => list().forEach((s) => DS.load(s)), 2500);

  DS.dialog = function () {
    const { sel, row } = HP();
    const body = h('div');
    const redraw = () => {
      const L = list();
      body.replaceChildren(
        h('p.muted', 'Isi Title otomatis dari tabel: CSV / Excel (simpan sebagai CSV), Google Sheets (bagikan "siapa saja yang punya link"), JSON, atau RSS berita. Pilih baris untuk mengganti nama, skor, jadwal, berita, dll. tanpa mengetik ulang.'),
        ...L.map((s) => srcBox(s)),
        h('div.row', h('button.btn.pri', { onclick: () => { L.push({ id: KM.uid(), name: 'Data ' + (L.length + 1), kind: 'gsheet', url: '', path: '', row: 0, auto: 0, refresh: 0, binds: [] }); KM.saveSettings(); redraw(); } }, '＋ Tambah data source')));
    };
    function srcBox(s) {
      const d = DS.data(s), titles = S.inputs.filter((i) => i.type === 'title');
      const url = h('input.grow', { value: s.url, placeholder: s.kind === 'file' ? 'C:\\folder\\data.csv' : 'https://…', onchange: (e) => { s.url = e.target.value.trim(); KM.saveSettings(); } });
      const tbl = h('div', { style: { maxHeight: '180px', overflow: 'auto', border: '1px solid var(--bd, #333)', borderRadius: '6px' } },
        h('table', { style: { width: '100%', fontSize: '12px', borderCollapse: 'collapse' } },
          h('tr', h('th', '#'), ...d.cols.slice(0, 8).map((c) => h('th', { style: { textAlign: 'left' } }, c))),
          ...d.rows.slice(0, 300).map((r, i) => h('tr', { style: { cursor: 'pointer', background: i === (s.row || 0) ? 'rgba(239,68,68,.25)' : '' }, onclick: () => { DS.select(s, i); redraw(); } },
            h('td', String(i + 1)), ...d.cols.slice(0, 8).map((c) => h('td', String(r[c] || '').slice(0, 60)))))));
      const binds = (s.binds || []).map((b, bi) => {
        const inp = KM.getInput(b.input), fields = inp ? KM.titles.defs(inp) : [];
        return h('div.row', sel(titles.map((i) => [i.id, KM.inputNum(i) + '. ' + i.title]), b.input, (v) => { b.input = v; KM.saveSettings(); redraw(); }),
          sel(fields.map((f) => [f.k, f.label]), b.field, (v) => { b.field = v; KM.saveSettings(); DS.apply(s); }), h('span', '←'),
          sel(d.cols.map((c) => [c, c]), b.col, (v) => { b.col = v; KM.saveSettings(); DS.apply(s); }),
          h('button.btn.sm', { onclick: () => { s.binds.splice(bi, 1); KM.saveSettings(); redraw(); } }, '✕'));
      });
      return h('div.sec',
        h('div.row', h('input', { value: s.name, style: { width: '160px', fontWeight: 700 }, onchange: (e) => { s.name = e.target.value; KM.saveSettings(); } }),
          sel([['gsheet', 'Google Sheets'], ['csv', 'CSV (internet)'], ['file', 'File CSV / JSON di PC'], ['json', 'JSON (internet)'], ['rss', 'RSS / Atom berita']], s.kind, (v) => { s.kind = v; KM.saveSettings(); redraw(); }),
          s.kind === 'file' && KM.isElectron ? h('button.btn.sm', { onclick: async () => { const f = (await KM.pickFiles('.csv,.tsv,.txt,.json', false))[0]; if (f && f.path) { s.url = f.path; KM.saveSettings(); await DS.load(s); redraw(); } } }, '📂') : null,
          h('button.btn.sm', { onclick: async () => { await DS.load(s); redraw(); } }, '⟳ Muat'),
          h('button.btn.sm', { onclick: () => { const L = list(); L.splice(L.indexOf(s), 1); KM.saveSettings(); redraw(); } }, 'Hapus')),
        row('Alamat', url),
        s.kind === 'json' ? row('Jalur data', h('input.grow', { value: s.path || '', placeholder: 'mis. data.items (kosong = otomatis)', onchange: (e) => { s.path = e.target.value.trim(); KM.saveSettings(); } })) : null,
        d.err ? h('p', { style: { color: '#ef4444' } }, '⚠ ' + d.err) : h('p.muted', d.rows.length + ' baris • ' + d.cols.length + ' kolom' + (d.at ? ' • dimuat ' + new Date(d.at).toLocaleTimeString('id-ID') : '')),
        tbl,
        h('div.row', h('button.btn', { onclick: () => { DS.prev(s); redraw(); } }, '◀ Baris sebelumnya'), h('b', ' ' + (d.rows.length ? (s.row || 0) + 1 + ' / ' + d.rows.length : '—') + ' '), h('button.btn', { onclick: () => { DS.next(s); redraw(); } }, 'Baris berikutnya ▶'),
          h('label', 'Maju otomatis'), h('input', { type: 'number', min: 0, value: s.auto || 0, style: { width: '64px' }, onchange: (e) => { s.auto = Math.max(0, +e.target.value || 0); KM.saveSettings(); } }), h('span.muted', 'dtk'),
          h('label', 'Muat ulang'), h('input', { type: 'number', min: 0, value: s.refresh || 0, style: { width: '64px' }, onchange: (e) => { s.refresh = Math.max(0, +e.target.value || 0); KM.saveSettings(); } }), h('span.muted', 'dtk')),
        h('h4', 'Ikat ke Title'),
        titles.length ? null : h('p.muted', 'Belum ada input Title — tambahkan Title Cepat dulu.'),
        ...binds,
        titles.length ? h('button.btn.sm', { onclick: () => { const t = titles[0], f = KM.titles.defs(t)[0]; (s.binds = s.binds || []).push({ input: t.id, field: f ? f.k : '', col: d.cols[0] || '' }); KM.saveSettings(); DS.apply(s); redraw(); } }, '＋ Ikat field') : null);
    }
    redraw();
    const off = () => {}; KM.on('ds', () => { if (body.isConnected) redraw(); });
    KM.ui.modal('🗂️ Data Source', body, [{ label: 'Selesai', cls: 'pri', fn: off }], 'wide');
  };

  // =====================================================================================================
  // API, menu, output monitor untuk Mix
  // =====================================================================================================
  const inpOf = (p) => KM.getInput(p.Input);
  const needMix = (p) => { const i = inpOf(p); if (!i || i.type !== 'mix') throw new Error('Input bukan Mix'); return i; };
  const needDS = (p) => { const s = DS.find(p.Value != null && p.Name == null ? null : p.Name); if (!s) throw new Error('Data source tidak ditemukan'); return s; };
  const fns = {
    MixCut: (p) => MX.take(needMix(p), 'cut', 0, p.Value),
    MixFade: (p) => { const m = needMix(p); return MX.take(m, 'fade', +p.Duration || +m.opts.dur || 500, p.Value); },
    MixPreview: (p) => MX.setPreview(needMix(p), p.Value),
    TelestratorOn: () => { TL.set(true); return true; }, TelestratorOff: () => { TL.set(false); return true; },
    TelestratorClear: () => { TL.clear(); return true; }, TelestratorUndo: () => { TL.undo(); return true; },
    DataSourceNextRow: (p) => DS.next(needDS(p)), DataSourcePreviousRow: (p) => DS.prev(needDS(p)),
    DataSourceSelectRow: (p) => DS.select(needDS(p), (+p.Value || 1) - 1),
    DataSourceAutoNextOn: (p) => { const s = needDS(p); s.auto = s.auto || 5; KM.saveSettings(); return true; },
    DataSourceAutoNextOff: (p) => { const s = needDS(p); s.auto = 0; KM.saveSettings(); return true; },
    DataSourceReload: (p) => { DS.load(needDS(p)); return true; },
    ReplayBufferStart: async () => { const r = KM.rbuf ? await KM.rbuf.start() : 'tidak tersedia'; if (r !== true) throw new Error(String(r)); return true; },
    ReplayBufferStop: () => { if (KM.rbuf) KM.rbuf.stop(); return true; },
    ReplayBufferToggle: () => { if (KM.rbuf) KM.rbuf.toggle(); return true; },
    ReplayBufferSave: async () => { if (!KM.rbuf) throw new Error('tidak tersedia'); return !!(await KM.rbuf.save()); },
    GoToPage: (p) => { const i = inpOf(p); if (!i || i.type !== 'pdf') throw new Error('Input bukan PDF / PowerPoint'); return T.pdf.go(i, +p.Value || 1); }
  };
  if (KM.api && KM.api.add) KM.api.add(fns);
  KM.on('ready', () => {});
  const hookUI = () => {
    if (!KM.ui || !KM.ui.actions) return setTimeout(hookUI, 300);
    KM.ui.actions.datasource = () => DS.dialog();
    KM.ui.actions.telestrator = () => TL.set(!TL.on);
    KM.ui.actions['rbuf-toggle'] = () => KM.rbuf && KM.rbuf.toggle();
    KM.ui.actions['rbuf-save'] = () => KM.rbuf && KM.rbuf.save();
    const dd = document.querySelector('button[data-act="external"]');
    if (dd && !document.querySelector('button[data-act="datasource"]')) {
      dd.parentNode.append(h('hr'), h('button', { 'data-act': 'datasource' }, h('i', { 'data-ic': 'grid' }), 'Data Source (Sheets / CSV / RSS)…'), h('button', { 'data-act': 'telestrator' }, h('i', { 'data-ic': 'pencil' }), 'Telestrator (gambar di Program)'),
        h('hr'), h('button', { 'data-act': 'rbuf-toggle' }, h('i', { 'data-ic': 'rewind' }), 'Replay buffer: mulai / berhenti'), h('button', { 'data-act': 'rbuf-save' }, h('i', { 'data-ic': 'save' }), 'Simpan replay buffer (N detik terakhir)'));
      if (window.KI && KI.hydrate) try { KI.hydrate(dd.parentNode); } catch (e) {}
    }
  };
  setTimeout(hookUI, 0);
})(window.KM);
