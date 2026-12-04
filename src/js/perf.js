/* KLM - mode performa (Hemat / Seimbang / Kualitas) */
'use strict';
(function (KM) {
  const PRESET = {
    hemat: { previewScale: 0.33, previewEvery: 1, thumbEvery: 8, thumbsPer: 1, h: 720, fps: 30, replay: [640, 360, 10], label: '🍃 Hemat' },
    seimbang: { previewScale: 0.5, previewEvery: 1, thumbEvery: 4, thumbsPer: 2, h: 1080, fps: null, replay: [640, 360, 15], label: '⚖ Seimbang' },
    kualitas: { previewScale: 1, previewEvery: 1, thumbEvery: 2, thumbsPer: 3, h: null, fps: null, replay: [960, 540, 15], label: '💎 Kualitas' }
  };
  KM.perf = {
    PRESET,
    label: () => (PRESET[KM.settings.perf || 'seimbang'] || PRESET.seimbang).label,
    apply(mode) {
      const p = PRESET[mode]; if (!p) return;
      const st = KM.settings;
      st.perf = mode;
      Object.assign(st, { previewScale: p.previewScale, previewEvery: p.previewEvery, thumbEvery: p.thumbEvery, thumbsPer: p.thumbsPer });
      // v1.20.1: mode performa hanya mengatur beban TAMPILAN (pratinjau, kartu, replay). Resolusi & fps OUTPUT tidak pernah
      // diubah di sini — dulu klik chip mode (mis. lewat Hemat) diam-diam mengubah output 1080p50 menjadi 720p30.
      st.replay = Object.assign({}, st.replay, { width: p.replay[0], height: p.replay[1], seconds: Math.min(st.replay.seconds || 15, p.replay[2]) });
      KM.saveSettings();
      KM.engine.resize();
      KM.toast('Mode performa: ' + p.label + ' — tampilan disesuaikan; output tetap ' + st.width + '×' + st.height + ' ' + st.fps + 'fps', 'ok');
      KM.perf.level = 0; st.perfLite = mode === 'hemat'; syncLite();
      KM.changed('perf');
    },
    /** laptop/PC lemah? (inti CPU sedikit / RAM kecil) */
    weak: () => (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4,
    level: 0,
    cycle() { const k = Object.keys(PRESET), i = k.indexOf(KM.settings.perf || 'seimbang'); KM.perf.apply(k[(i + 1) % k.length]); }
  };
  const syncLite = () => document.body && document.body.classList.toggle('lite', !!KM.settings.perfLite || KM.settings.perf === 'hemat');
  // pertama kali dipakai di perangkat lemah → langsung mode Hemat (720p30, monitor & kartu ringan)
  if (KM.firstRun && KM.perf.weak()) {
    const st = KM.settings, p = PRESET.hemat;
    Object.assign(st, { perf: 'hemat', perfLite: true, previewScale: p.previewScale, previewEvery: p.previewEvery, thumbEvery: p.thumbEvery, thumbsPer: p.thumbsPer, width: 1280, height: 720, fps: 30 });
    st.replay = Object.assign({}, st.replay, { width: 640, height: 360, seconds: 10 });
    KM.perf.autoPicked = true;
  }
  // v1.14.3: Preview tidak lagi dijarangkan — hapus nilai lama (Hemat = 2, otomatis = 3) yang terlanjur tersimpan
  if ((KM.settings.previewEvery || 1) > 1) { KM.settings.previewEvery = 1; try { KM.saveSettings(); } catch (e) {} }
  document.addEventListener('DOMContentLoaded', syncLite); setTimeout(syncLite, 0);
  // ---------- performa otomatis: bila tampilan tertinggal, beban TAMPILAN diringankan (thumbnail & efek) — sekali saja ----------
  // v1.20.1: resolusi & fps OUTPUT tidak pernah diturunkan otomatis. Dulu fps tampilan yang turun sesaat (mis. beku sesaat,
  // atau saat Program digambar mesin native sehingga fps tampilan tidak mewakili output) membuat output 1080p50 berubah sendiri
  // menjadi 720p lalu 960×540 30p dan tersimpan. Kini hanya saran (sekali per sesi) bila tetap berat.
  let low = 0, suggested = false;
  KM.on('fps', (fps) => {
    const st = KM.settings, E = KM.engine, N = KM.nengine;
    if (st.autoPerf === false || document.hidden || !E || E.quiet) { low = 0; return; }
    if (N && N.pgm && N.fps > 0) { low = 0; return; } // Program digambar mesin native → fps tampilan bukan ukuran output
    if (performance.now() < 30000 || !KM.state.inputs.length) { low = 0; return; }
    if (fps >= st.fps * 0.8) { low = Math.max(0, low - 1); return; }
    if (++low < 6) return; // ±6 detik berturut-turut tertinggal
    low = 0;
    if (KM.perf.level < 1) {
      KM.perf.level = 1; st.perfLite = true; syncLite(); KM.ui && KM.ui.fitStage && KM.ui.fitStage();
      KM.toast('Performa otomatis: thumbnail & efek tampilan diringankan agar tetap mulus (output tidak diubah)', 'info', 4500);
      KM.saveSettings(); KM.changed('perf');
    } else if (!suggested && !(KM.state.recording || KM.state.streaming)) {
      suggested = true;
      KM.toast('PC tampak berat untuk ' + st.width + '×' + st.height + ' ' + st.fps + 'fps. Bila perlu, turunkan output di Pengaturan → Output (KLM tidak mengubahnya otomatis).', 'warn', 9000);
    }
  });
})(window.KM);
