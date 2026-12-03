/* KLM - Undo / Redo (Ctrl+Z / Ctrl+Y) untuk perubahan di mixer: tambah/hapus/urutan input, nama, posisi & crop,
   warna, key, layer, audio input & bus, serta pengaturan transisi.
   Dirancang aman untuk siaran langsung: yang dikembalikan hanya bagian yang berubah — input lain TIDAK dimuat ulang,
   Program/Preview tidak dipindah. Input baru dibuat ulang (perangkat/file dibuka lagi) hanya bila sumbernya ikut berubah
   (mis. undo hapus input, atau ganti kamera/file). Perpindahan Program/Preview, putar/jeda, dan grafis UTC tidak dicatat. */
'use strict';
(function (KM) {
  const S = KM.state;
  const U = KM.undo = { stack: [], redo: [], max: 60 };
  // kunci opsi yang berarti "sumber" berubah → input dibuat ulang saat dikembalikan
  const HEAVY = new Set(['url', 'path', 'deviceId', 'audioDeviceId', 'items', 'sourceId', 'source', 'width', 'height', 'fps', 'ndiName', 'srtPort',
    'camId', 'bgUrl', 'bgPath', 'fgUrl', 'quality', 'bitrate', 'latency', 'sysAudio', 'pcAudio', 'processing', 'apName', 'token']);
  // perubahan yang dicatat (event lain seperti putar/jeda, tally, rekam tidak)
  const WATCH = new Set(['input', 'inputs', 'title', 'audio', 'audio-vol', 'trans-cfg', 'fx', 'playlist', 'overlay']);

  // hanya perubahan dari pengguna (mouse/keyboard di jendela KLM) yang menjadi langkah undo;
  // perubahan otomatis (video selesai dimuat, hitung mundur title, HP remote) diserap diam-diam
  let lastUser = 0;
  ['pointerdown', 'keydown', 'input', 'change', 'wheel', 'drop'].forEach((ev) => document.addEventListener(ev, () => { lastUser = performance.now(); }, true));

  const busSnap = () => (KM.audio && KM.audio.master ? [KM.audio.master, KM.audio.busA, KM.audio.busB].map((b) => [b.vol, !!b.muted]) : null);
  // isi komentar yang sedang tayang (panel Komentar Live) berganti terus → bukan langkah undo
  const ser = (i) => { const d = KM.inputs.serialize(i); if (d.opts && /^live-(komentar|subtitle)$/.test(d.opts.template)) delete d.opts.fields; return d; };
  function snapshot() {
    const st = KM.settings;
    return {
      inputs: S.inputs.map((i) => ({ id: i.id, type: i.type, j: JSON.stringify(ser(i)) })),
      tr: JSON.stringify([st.transitions, st.stingers, st.overlayFx]),
      bus: JSON.stringify(busSnap())
    };
  }
  const same = (a, b) => a.tr === b.tr && a.bus === b.bus && a.inputs.length === b.inputs.length && a.inputs.every((x, i) => x.id === b.inputs[i].id && x.j === b.inputs[i].j);

  /** keterangan singkat langkah (untuk toast & menu) */
  function describe(from, to) {
    const fm = new Map(from.inputs.map((x) => [x.id, x])), tm = new Map(to.inputs.map((x) => [x.id, x]));
    const name = (x) => { try { return JSON.parse(x.j).title || x.type; } catch (e) { return x.type; } };
    const gone = from.inputs.filter((x) => !tm.has(x.id)), added = to.inputs.filter((x) => !fm.has(x.id));
    if (gone.length && !added.length) return 'hapus input "' + name(gone[0]) + '"' + (gone.length > 1 ? ' (+' + (gone.length - 1) + ')' : '');
    if (added.length && !gone.length) return 'tambah input "' + name(added[0]) + '"' + (added.length > 1 ? ' (+' + (added.length - 1) + ')' : '');
    const changed = to.inputs.filter((x) => fm.has(x.id) && fm.get(x.id).j !== x.j);
    if (changed.length === 1) {
      const a = JSON.parse(fm.get(changed[0].id).j), b = JSON.parse(changed[0].j);
      const ks = Object.keys(Object.assign({}, a, b)).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      const lbl = { title: 'nama', pos: 'posisi/crop', cc: 'warna', key: 'chroma key', layers: 'layer', audio: 'audio', opts: 'pengaturan', loop: 'loop', color: 'warna label' };
      return (ks.map((k) => lbl[k] || k).slice(0, 2).join(' & ') || 'pengaturan') + ' "' + name(changed[0]) + '"';
    }
    if (changed.length > 1) return 'ubah ' + changed.length + ' input';
    if (from.inputs.map((x) => x.id).join() !== to.inputs.map((x) => x.id).join()) return 'urutan input';
    if (from.bus !== to.bus) return 'volume/mute bus audio';
    if (from.tr !== to.tr) return 'pengaturan transisi';
    return 'perubahan';
  }

  // ---- pencatatan ----
  let base = null, lastPush = 0, applying = false, lastKey = '';
  function record() {
    if (applying || !KM.inputs) return;
    const cur = snapshot();
    if (!base) { base = cur; return; }
    if (same(cur, base)) return;
    if (performance.now() - lastUser > 2500) { base = cur; return; } // bukan dari pengguna → jadikan patokan baru
    const key = describe(base, cur), now = performance.now();
    // geser fader / ketik nama / tarik posisi beruntun dalam 1,2 detik = SATU langkah
    if (U.stack.length && key === lastKey && now - lastPush < 1200) { lastPush = now; base = cur; return; }
    U.stack.push({ snap: base, label: key }); if (U.stack.length > U.max) U.stack.shift();
    U.redo.length = 0; base = cur; lastPush = now; lastKey = key;
    KM.emit('undo-change');
  }
  // event debounce hanya membawa jenis perubahan TERAKHIR → tandai sendiri bila ada perubahan yang dicatat
  let dirty = false;
  KM.on('change', (w) => { if (WATCH.has(w)) dirty = true; });
  KM.on('change-debounced', () => { if (dirty) { dirty = false; (window.requestIdleCallback || ((f) => setTimeout(f, 0)))(() => record(), { timeout: 800 }); } });
  // dialog pengaturan input mengubah objek langsung (tanpa event perubahan) → cek berkala HANYA selama dialog terbuka & pengguna
  // aktif, di waktu senggang. (Dulu tiap 1,5 detik selama pengguna aktif seluruh input di-JSON-kan → frame tersendat.)
  // Perubahan terakhir yang belum tercatat tetap ikut karena undo() memanggil record() lebih dulu.
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 0));
  setInterval(() => { if (performance.now() - lastUser < 3000 && document.querySelector('.modal-bg')) idle(() => record(), { timeout: 1000 }); }, 2000);

  // ---- mengembalikan ----
  const T = () => KM.inputTypes;
  function recreate(data, idx) {
    const old = KM.getInput(data.id), pv = S.previewId, pg = S.programId, ovl = S.overlays.map((o) => o.inputId);
    if (old) KM.inputs.remove(old);
    const inp = KM.inputs.create(data.type, data);
    const i = S.inputs.indexOf(inp); if (idx >= 0 && i !== idx) { S.inputs.splice(i, 1); S.inputs.splice(Math.min(idx, S.inputs.length), 0, inp); }
    // Program / Preview / overlay tetap seperti sebelum undo (undo tidak memindah siaran)
    if (KM.getInput(pv)) S.previewId = pv;
    S.programId = KM.getInput(pg) ? pg : null;
    S.overlays.forEach((o, k) => { if (ovl[k] === data.id) o.inputId = data.id; });
    return inp;
  }
  function lightApply(inp, a, b) {
    const keepF = inp.opts && /^live-(komentar|subtitle)$/.test(inp.opts.template) ? inp.opts.fields : null;
    for (const k of Object.keys(Object.assign({}, a, b))) {
      if (k === 'id' || k === 'rt' || k === 'type') continue;
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      if (k in b) inp[k] = KM.deepClone(b[k]); else delete inp[k];
    }
    if (keepF && inp.opts && !inp.opts.fields) inp.opts.fields = keepF;
    if (JSON.stringify(a.audio) !== JSON.stringify(b.audio) && KM.audio && KM.audio.apply) { try { KM.audio.apply(inp); } catch (e) {} }
    const t = T()[inp.type];
    if (t && t.paint) { try { t.paint(inp); } catch (e) {} }
    if (inp.rt) { inp.rt.thumbAt = 0; inp.rt.dirty = true; }
  }
  function heavyDiff(a, b) {
    if (a.type !== b.type) return true;
    const ao = a.opts || {}, bo = b.opts || {};
    for (const k of Object.keys(Object.assign({}, ao, bo))) if (HEAVY.has(k) && JSON.stringify(ao[k]) !== JSON.stringify(bo[k])) return true;
    return false;
  }
  function apply(target) {
    applying = true;
    try {
      const want = new Map(target.inputs.map((x) => [x.id, x]));
      S.inputs.slice().forEach((i) => { if (!want.has(i.id)) KM.inputs.remove(i); });
      if (KM.license) KM.license._quiet = true;
      try {
        target.inputs.forEach((x, idx) => {
          const inp = KM.getInput(x.id), b = JSON.parse(x.j);
          if (!inp) { try { recreate(b, idx); } catch (e) { console.warn('[KLM] undo: gagal membuat ulang input', e); } return; }
          const a = ser(inp);
          if (JSON.stringify(a) === x.j) return;
          if (heavyDiff(a, b)) recreate(b, idx); else lightApply(inp, a, b);
        });
      } finally { if (KM.license) KM.license._quiet = false; }
      // urutan
      const order = target.inputs.map((x) => x.id);
      S.inputs.sort((p, q) => order.indexOf(p.id) - order.indexOf(q.id));
      // transisi & bus
      if (target.tr !== snapshot().tr) { const [tr, sg, of] = JSON.parse(target.tr); Object.assign(KM.settings, { transitions: tr, stingers: sg, overlayFx: of }); KM.saveSettings(); try { KM.ui.renderTransSlots && KM.ui.renderTransSlots(); } catch (e) {} KM.changed('trans-cfg'); }
      const bs = JSON.parse(target.bus);
      if (bs && KM.audio && KM.audio.master) ['M', 'A', 'B'].forEach((n, k) => { if (KM.audio.busOf(n).vol !== bs[k][0]) KM.audio.setBusVol(n, bs[k][0]); if (!!KM.audio.busOf(n).muted !== bs[k][1]) KM.audio.setBusMute(n, bs[k][1]); });
      if (!KM.getInput(S.previewId)) S.previewId = S.inputs[0] ? S.inputs[0].id : null;
      KM.changed('inputs');
    } finally {
      setTimeout(() => { base = snapshot(); applying = false; KM.emit('undo-change'); }, 250); // tunggu debounce perubahan selesai
    }
  }

  U.canUndo = () => U.stack.length > 0;
  U.canRedo = () => U.redo.length > 0;
  U.undo = function () {
    if (applying) return;
    record(); // perubahan terakhir yang belum tercatat ikut masuk
    const e = U.stack.pop(); if (!e) return KM.toast('Tidak ada yang bisa dibatalkan');
    U.redo.push({ snap: snapshot(), label: e.label });
    apply(e.snap); lastKey = '';
    KM.toast('↶ Dibatalkan: ' + e.label, 'ok', 2200);
  };
  U.redoNow = function () {
    if (applying) return;
    const e = U.redo.pop(); if (!e) return KM.toast('Tidak ada yang bisa diulangi');
    U.stack.push({ snap: snapshot(), label: e.label });
    apply(e.snap); lastKey = '';
    KM.toast('↷ Diulangi: ' + e.label, 'ok', 2200);
  };
  /** mulai bersih (preset baru / dibuka / dipulihkan): riwayat lama tidak berlaku untuk input yang berbeda */
  U.reset = function () { U.stack.length = 0; U.redo.length = 0; base = null; lastKey = ''; setTimeout(() => { base = snapshot(); KM.emit('undo-change'); }, 400); };

  // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z — di kolom teks tetap undo bawaan kolom itu
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase(); if (k !== 'z' && k !== 'y') return;
    const t = e.target, tag = (t.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable) return;
    e.preventDefault();
    if (k === 'y' || (k === 'z' && e.shiftKey)) U.redoNow(); else U.undo();
  });
  setTimeout(() => { if (!base) base = snapshot(); }, 3000);
})(window.KM);
