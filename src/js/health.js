/* KLM - Monitor Kesehatan: memantau CPU, memori, frame mixer, mesin native, ruang disk rekaman, encoder streaming
   dan kelancaran tampilan selama siaran panjang. Memberi peringatan SEBELUM masalah terlihat di siaran.
   Indikator di bilah atas (#st-health); klik → panel rincian + laporan yang bisa disalin. */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const HIST = 150; // 150 × 2 detik = 5 menit grafik
  const H = KM.health = { sys: null, level: 'ok', issues: [], log: [], hist: { cpu: [], fps: [], mem: [] }, started: Date.now() };

  // ---- kelancaran tampilan: jeda event loop (tampilan tersendat / macet sesaat) ----
  let lagMax = 0, lagT = performance.now();
  setInterval(() => { const n = performance.now(), d = n - lagT - 500; if (d > lagMax) lagMax = d; lagT = n; }, 500);

  // ---- frame panjang (Long Animation Frames API): kapan tampilan tersendat, aksi apa yang memicunya & kode mana ----
  // dicatat agar "Salin laporan" berisi bukti nyata dari PC pengguna (bukan tebakan)
  H.jank = [];
  let lastAct = { t: 0, what: '' };
  const actOf = (el) => {
    const b = el && el.closest && el.closest('[data-tab],[data-act],button,.card,.strip,select,input,label');
    if (!b) return '';
    const tab = b.dataset && (b.dataset.tab || b.dataset.act);
    const txt = (b.getAttribute('title') || b.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return (tab ? tab + ': ' : '') + txt;
  };
  document.addEventListener('pointerdown', (e) => { lastAct = { t: performance.now(), what: actOf(e.target) || e.target.tagName }; }, true);
  document.addEventListener('keydown', (e) => { lastAct = { t: performance.now(), what: 'tombol ' + e.key }; }, true);
  // memori JS halaman (butuh --enable-precise-memory-info, dipasang proses utama) → deteksi jeda pembersihan memori (GC)
  // PC: heap JS + heap Blink (DOM/kanvas/gambar) dari proses tampilan — GC besar membersihkan keduanya sekaligus
  const memKB = () => { try { return window.klm && window.klm.mem ? window.klm.mem() : null; } catch (e) { return null; } };
  const heapNow = () => { const m = memKB(); if (m) return (m.js + m.blink) * 1024; return performance.memory ? performance.memory.usedJSHeapSize : 0; };
  H.heap = [];
  setInterval(() => { const u = heapNow(); if (!u) return; H.heap.push({ t: performance.now(), u }); if (H.heap.length > 20) H.heap.shift(); }, 1000);
  // jendela diperkecil / disembunyikan (dari proses utama) — frame pada rentang ini bukan tersendat yang terlihat
  H.win = { min: false, vis: true }; H.invis = []; H.hiddenLf = 0;
  const winOff = () => H.win.min || H.win.vis === false;
  if (KM.isElectron && window.klm && window.klm.on) window.klm.on('win:state', (w) => {
    const was = winOff(); H.win = w || H.win; const now = performance.now();
    if (!was && winOff()) H.invis.push({ from: now, to: Infinity });
    else if (was && !winOff() && H.invis.length) H.invis[H.invis.length - 1].to = now + 1500; // sesaat sesudah tampil lagi juga diabaikan
    if (H.invis.length > 40) H.invis.shift();
  });
  const inInvis = (a, b) => H.invis.some((x) => a < x.to && b > x.from);
  H.lf = []; // semua frame >50 ms (5 menit terakhir) — tersendat kecil yang terasa sebagai fps turun
  H.bootLf = { n: 0, max: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        // saat KLM dibuka (jendela belum tampil / modul dinyalakan) dan saat jendela tersembunyi/diminimize, frame panjang
        // bukan tersendat yang terlihat → dihitung terpisah, tidak dicatat sebagai masalah
        if (!KM.bootT || !KM.bootT.ready || e.startTime < KM.bootT.ready + 1500) { H.bootLf.n++; H.bootLf.max = Math.max(H.bootLf.max, Math.round(e.duration)); continue; }
        if (document.visibilityState === 'hidden' || winOff() || inInvis(e.startTime, e.startTime + e.duration)) { H.hiddenLf++; continue; }
        // frame ±1 detik tanpa kode yang berjalan = tampilan sedang tidak digambar (jendela tertutup jendela lain / layar mati), bukan beban KLM
        if (e.duration > 950 && e.duration < 1060 && !(e.blockingDuration > 0) && !(e.scripts || []).some((x) => x.duration > 5)) { H.hiddenLf++; continue; }
        const t = performance.timeOrigin + e.startTime;
        H.lf.push({ t, d: Math.round(e.duration) }); while (H.lf.length && H.lf[0].t < Date.now() - 300000) H.lf.shift();
        if (e.duration < 120) continue;
        const sc = (e.scripts || []).slice().sort((a, b) => b.duration - a.duration).slice(0, 2)
          .map((x) => Math.round(x.duration) + 'ms ' + ((x.sourceFunctionName || x.invoker || '?') + ' ' + String(x.sourceURL || '').split('/').pop().split('?')[0] + (x.sourceCharPosition > 0 ? '@' + x.sourceCharPosition : '')).trim());
        const lay = (e.scripts || []).reduce((a, x) => a + (x.forcedStyleAndLayoutDuration || 0), 0);
        const act = lastAct.t > e.startTime - 1000 && lastAct.t < e.startTime + e.duration ? lastAct.what : '';
        // langkah KLM yang tercatat lama di dalam rentang frame ini (pesan HP/KLMCAM LAN & internet, buka/tutup koneksi HP)
        let msg = '';
        if (KM.link) {
          const hits = (KM.link.slow || []).filter((q) => q.at >= e.startTime - 5 && q.at <= e.startTime + e.duration);
          if (hits.length) msg = hits.slice(-3).map((h) => (h.size != null ? 'pesan "' + h.t + '"' + (h.role ? '/' + h.role : '') + ' ' + Math.round(h.size / 1024) + ' KB baca ' + h.parse + ' ms tangani ' + h.run + ' ms' : h.t + ' ' + h.run + ' ms')).join(' + ');
          else if ((e.scripts || []).some((x) => /onmessage/i.test(x.invoker || '') && x.duration > 200)) msg = 'tidak ada langkah KLM yang lama di dalamnya (jeda di luar kode KLM)';
        }
        // memori JS turun banyak di sekitar frame ini → kemungkinan besar jeda GC (bukan kode KLM yang lambat)
        let gc = 0; { const before = H.heap.filter((x) => x.t <= e.startTime).pop(), u = heapNow(); if (before && u && before.u - u > 30e6) gc = Math.round((before.u - u) / 1e6); }
        const j = { t, d: Math.round(e.duration), blk: Math.round(e.blockingDuration || 0), lay: Math.round(lay), act, sc, gc, msg };
        H.jank.push(j); if (H.jank.length > 60) H.jank.shift();
        if (e.duration >= 250) addLog('warn', 'Tampilan tersendat ' + j.d + ' ms' + (act ? ' saat "' + act + '"' : '') + (sc[0] ? ' — ' + sc[0] : '') + (msg ? ' — ' + msg : '') + (gc ? ' (memori JS turun ' + gc + ' MB: jeda GC)' : ''));
      }
    }).observe({ type: 'long-animation-frame', buffered: false });
  } catch (e) { /* API belum didukung */ }

  const natS = [];
  const st = { loud: 0, fpsLow: 0, cpuHi: 0, encSlow: 0, natHeavy: 0, lag: 0, memBase: 0, heapHi: 0, netDrop: 0, evSeen: 0, lastFps: 0 };
  const toasted = {}; // kunci masalah → waktu terakhir diberi tahu (jeda 10 menit)
  const gb = (b) => b / 1073741824;
  const fmtGB = (b) => (gb(b) >= 100 ? Math.round(gb(b)) : gb(b).toFixed(1)) + ' GB';
  const fmtDur = (min) => (min >= 120 ? Math.floor(min / 60) + ' jam ' + Math.round(min % 60) + ' mnt' : Math.round(min) + ' menit');
  const nat = () => KM.nengine || {};
  /** fps yang benar-benar menjadi output: mesin native bila Program digambar native, selain itu mesin JS */
  const outFps = () => (nat().pgm && nat().fps ? nat().fps : KM.engine.fps);
  /** perkiraan byte per detik yang ditulis ke disk (rekam + MultiCorder + replay tidak ke disk) */
  function writeRate() {
    const s = KM.settings; let kbps = 0;
    if (S.recording) kbps += (+s.recVideoKbps || 12000) + (+s.recAudioKbps || 192);
    if (KM.vert && KM.vert.recording) kbps += (+KM.vert.cfg().vbitrate || 4500) * 1.8 + 192;
    if (KM.mt && KM.mt.running) kbps += KM.mt.rate() * 8 / 1000;
    if (S.multicorder) kbps += (KM.rec.mc || []).length * ((+s.recVideoKbps || 12000) + 128);
    return kbps * 1000 / 8;
  }

  function addLog(lvl, msg) { H.log.push({ t: Date.now(), lvl, msg }); if (H.log.length > 200) H.log.splice(0, H.log.length - 200); }
  H.note = (msg, lvl) => addLog(lvl || 'warn', msg);
  const push = (arr, v) => { arr.push(v); if (arr.length > HIST) arr.shift(); };

  async function tick() {
    let sys = null;
    if (KM.isElectron) { try { sys = await window.klm.invoke('sys:health', { recFolder: KM.defaultFolder ? await KM.defaultFolder('rec') : '', boot: !(H.bootMain && H.bootMain.shown) }); } catch (e) {} }
    H.sys = sys; if (sys && sys.boot) H.bootMain = sys.boot;
    const iss = [], E = KM.engine, N = nat(), fpsT = +KM.settings.fps || 30;
    // berapa lama Program/Preview digambar mesin native (sampel saat tidak ada dialog yang menutupi monitor)
    if (N.state === 'ready' && !document.hidden && !document.querySelector('.modal-bg')) { natS.push({ pgm: !!N.pgm, pvw: !!N.pvw, why: N.why ? N.why.pgm || '' : '' }); if (natS.length > HIST) natS.shift(); }
    const add = (key, lvl, title, tip) => iss.push({ key, lvl, title, tip });

    // 1) frame mixer turun (bukan mode diam yang memang sengaja hemat)
    const f = outFps(); st.lastFps = f;
    if (!E.quiet && !document.hidden && !winOff() && f > 0 && f < fpsT * 0.88) st.fpsLow++; else st.fpsLow = 0; // jendela diminimize: render memang dijeda
    if (st.fpsLow >= 5) add('fps', f < fpsT * 0.6 ? 'bad' : 'warn', 'Frame mixer turun: ' + f + ' dari ' + fpsT + ' fps', 'Gerakan di siaran bisa patah-patah. Pilih mode performa Hemat/Seimbang, kurangi input video yang tampil bersamaan, atau turunkan resolusi/fps output.');
    // 2) mesin native kehabisan waktu per frame (GPU berat)
    if (N.state === 'ready' && N.ms > 0 && N.ms > (1000 / fpsT) * 0.85) st.natHeavy++; else st.natHeavy = 0;
    if (st.natHeavy >= 5) add('gpu', 'warn', 'GPU berat: ' + N.ms.toFixed(1) + ' ms per frame (batas ' + (1000 / fpsT).toFixed(1) + ' ms)', 'Kartu grafis hampir penuh. Kurangi efek/LUT/chroma, input 4K, atau tutup aplikasi lain yang memakai GPU (game, browser dengan video).');
    // 3) CPU PC penuh
    if (sys && sys.cpu != null) { push(H.hist.cpu, sys.cpu); if (sys.cpu >= 90) st.cpuHi++; else st.cpuHi = 0; }
    if (st.cpuHi >= 10) add('cpu', st.cpuHi >= 30 ? 'bad' : 'warn', 'CPU hampir penuh (' + sys.cpu + '%) selama ' + (st.cpuHi * 2) + ' detik', 'Pakai encoder GPU (NVENC/QSV/AMF) untuk rekam & streaming, turunkan preset encoder, tutup aplikasi lain, atau pilih mode Hemat.');
    push(H.hist.fps, E.quiet ? fpsT : f);
    // 4) memori
    if (sys) {
      push(H.hist.mem, sys.appMem);
      const freePct = sys.memFree / sys.memTotal;
      if (sys.memFree < 600 || freePct < 0.06) add('ram', sys.memFree < 300 ? 'bad' : 'warn', 'RAM PC hampir habis (sisa ' + sys.memFree + ' MB)', 'Tutup aplikasi lain (browser, editor video). Windows mulai memakai disk sebagai memori sehingga semuanya melambat.');
      // memori KLM terus naik: patokan diambil setelah 5 menit berjalan (setelah semua input dimuat)
      if (!st.memBase && Date.now() - H.started > 300000) st.memBase = sys.appMem;
      if (st.memBase && sys.appMem > Math.max(st.memBase * 2.2, st.memBase + 2500)) add('leak', 'warn', 'Memori KLM naik dari ' + st.memBase + ' MB ke ' + sys.appMem + ' MB', 'Bila tidak ada input baru yang ditambahkan, simpan preset lalu mulai ulang KLM saat jeda acara. Kirim laporan (tombol "Salin laporan") agar bisa diperbaiki.');
    }
    if (performance.memory && performance.memory.jsHeapSizeLimit) {
      const r = performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit;
      if (r > 0.8) st.heapHi++; else st.heapHi = 0;
      if (st.heapHi >= 5) add('heap', r > 0.92 ? 'bad' : 'warn', 'Memori tampilan ' + Math.round(r * 100) + '% dari batas', 'Hapus input yang tidak dipakai, terutama daftar putar foto/video besar. Simpan preset lalu mulai ulang KLM saat jeda.');
    }
    // 5) disk rekaman
    if (sys && sys.disk) {
      const rate = writeRate(), free = sys.disk.free;
      if (rate > 0) {
        const min = free / rate / 60;
        if (min < 15 || free < 2 * 1073741824) add('disk', 'bad', 'Disk rekaman hampir penuh: sisa ' + fmtGB(free) + ' (± ' + fmtDur(min) + ')', 'Rekaman akan berhenti saat disk penuh. Hapus/pindahkan file lama, atau ganti folder rekaman ke drive lain di Pengaturan → Rekam.');
        else if (min < 60) add('disk', 'warn', 'Sisa disk rekaman ± ' + fmtDur(min) + ' (' + fmtGB(free) + ')', 'Cukup untuk acara pendek. Untuk acara panjang kosongkan disk atau pindah folder rekaman ke drive lain.');
      } else if (free < 5 * 1073741824) add('disk', 'warn', 'Disk folder rekaman tinggal ' + fmtGB(free), 'Rekaman berikutnya hanya muat sebentar. Kosongkan disk atau pindahkan folder rekaman di Pengaturan → Rekam.');
    }
    // 6) streaming: encoder tidak kuat realtime / jaringan lambat
    const sp = S.streaming && KM.rec.stats ? parseFloat(KM.rec.stats.speed) : 0;
    if (sp && sp < 0.95) st.encSlow++; else st.encSlow = 0;
    if (st.encSlow >= 5) add('enc', sp < 0.85 ? 'bad' : 'warn', 'Encoder streaming tertinggal (kecepatan ' + KM.rec.stats.speed + ')', 'Penonton akan mengalami buffering. Pakai encoder GPU, turunkan bitrate/resolusi, atau preset encoder lebih cepat.');
    const dr = KM.rec.dropped || 0;
    if (S.streaming && dr > st.netDrop) add('net', 'warn', 'Jaringan/encoder lambat: ' + (dr - st.netDrop) + ' potongan data dibuang', 'Koneksi upload tidak cukup. Turunkan bitrate streaming atau pakai kabel LAN.');
    st.netDrop = dr;
    // 6b) loudness saat rekam/streaming: terlalu pelan / terlalu keras selama ±1 menit (short-term LUFS)
    const LD = KM.loud;
    if (LD && LD.ok && (S.streaming || S.recording || S.srt) && isFinite(LD.s) && LD.s > -60) {
      const tg = LD.target(), d = LD.s - tg;
      st.loud = d > 4 ? Math.max(1, (st.loud > 0 ? st.loud : 0) + 1) : d < -9 ? Math.min(-1, (st.loud < 0 ? st.loud : 0) - 1) : 0;
    } else st.loud = 0;
    if (st.loud >= 30) add('loud', 'warn', 'Suara siaran terlalu keras (' + LD.fmt(LD.s) + ' LUFS, target ' + LD.target() + ')', 'Turunkan fader MASTER atau input yang paling keras. Platform akan mengecilkan suara Anda, dan limiter bekerja terus (suara terdengar tertekan).');
    if (st.loud <= -30) add('loud', 'warn', 'Suara siaran terlalu pelan (' + LD.fmt(LD.s) + ' LUFS, target ' + LD.target() + ')', 'Naikkan gain mic/input atau fader MASTER. Penonton harus membesarkan volume; gunakan strip LOUDNESS di tab Audio sebagai patokan.');
    if (LD && LD.ok && KM.settings.masterLimiter === false && isFinite(LD.tp) && LD.tp > -0.1 && (S.streaming || S.recording)) add('clip', 'bad', 'Suara pecah (clipping) di Master', 'Nyalakan limiter Master (tombol LIMIT di strip LOUDNESS) atau turunkan fader.');
    // 7) tampilan tersendat
    const lag = lagMax; lagMax = 0;
    if (lag > 300) st.lag++; else st.lag = Math.max(0, st.lag - 1);
    if (st.lag >= 3) add('lag', lag > 1500 ? 'bad' : 'warn', 'Tampilan KLM tersendat (jeda ' + Math.round(lag) + ' ms)', 'Biasanya karena CPU penuh atau terlalu banyak grafis/input bergerak. Tutup panel yang tidak dipakai dan cek CPU.');
    // 8) kejadian dari proses utama (pemulihan layar hitam, GPU berhenti, dll.)
    if (sys && sys.events) {
      const fresh = sys.events.filter((e) => e.t > st.evSeen);
      if (fresh.length) {
        st.evSeen = fresh[fresh.length - 1].t;
        fresh.forEach((e) => addLog(/berhenti|polos|muat ulang/.test(e.m) ? 'warn' : 'info', e.m));
        const g = fresh.find((e) => /proses GPU berhenti|layar tetap polos|tampilan berhenti/.test(e.m));
        if (g && Date.now() - H.started > 20000) KM.toast('KLM memulihkan tampilan otomatis (' + g.m + ')', 'warn', 6000);
      }
    }

    // ringkas → level + beri tahu masalah baru
    const was = new Set(H.issues.map((x) => x.key + x.lvl));
    H.issues = iss;
    const now = Date.now();
    for (const x of iss) {
      if (!was.has(x.key + x.lvl)) addLog(x.lvl, x.title);
      // 45 detik pertama (KLM baru dibuka, beban tinggi wajar): tanpa notifikasi
      if (now - H.started > 45000 && (!toasted[x.key] || now - toasted[x.key] > 600000)) { toasted[x.key] = now; KM.toast('⚠ ' + x.title, x.lvl === 'bad' ? 'err' : 'warn', 7000); }
    }
    for (const k of Object.keys(toasted)) if (!iss.some((x) => x.key === k) && now - toasted[k] > 60000) delete toasted[k];
    H.level = iss.some((x) => x.lvl === 'bad') ? 'bad' : iss.length ? 'warn' : 'ok';
    renderChip(); if (panel) panel.update();
    KM.emit('health', H);
  }
  let busy = false;
  setInterval(async () => { if (busy) return; busy = true; try { await tick(); } catch (e) { console.warn('[KLM] health', e); } finally { busy = false; } }, 2000);

  // ---------- indikator di bilah atas ----------
  const LBL = { ok: 'Sehat', warn: 'Perhatian', bad: 'Masalah' };
  function renderChip() {
    const el = document.getElementById('st-health'); if (!el) return;
    const k = H.level + '|' + H.issues.length;
    if (el._k === k) return; el._k = k;
    el.className = 'st health ' + H.level;
    el.innerHTML = '<i class="hdot"></i>' + LBL[H.level] + (H.issues.length > 1 ? ' <b>' + H.issues.length + '</b>' : '');
    el.title = H.issues.length ? H.issues.map((x) => '• ' + x.title).join('\n') + '\n\nKlik untuk rincian' : 'Semua normal — klik untuk rincian kesehatan sistem';
  }

  // ---------- panel rincian ----------
  let panel = null;
  function spark(arr, max, color) {
    const W = 220, Hh = 40, c = h('canvas', { width: W * 2, height: Hh * 2, style: { width: W + 'px', height: Hh + 'px' } });
    const g = c.getContext('2d'); g.scale(2, 2);
    if (arr.length > 1) {
      const m = max || Math.max(1, ...arr) * 1.15;
      g.beginPath(); arr.forEach((v, i) => { const x = (i / (HIST - 1)) * W, y = Hh - 2 - Math.min(1, v / m) * (Hh - 4); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.strokeStyle = color; g.lineWidth = 1.5; g.stroke();
      g.lineTo(((arr.length - 1) / (HIST - 1)) * W, Hh); g.lineTo(0, Hh); g.closePath(); g.globalAlpha = 0.14; g.fillStyle = color; g.fill();
    }
    return c;
  }
  function tiles() {
    const s = H.sys, N = nat(), fpsT = +KM.settings.fps || 30, out = [];
    const t = (label, val, sub, lvl, sp) => out.push(h('div.htile' + (lvl ? '.' + lvl : ''), h('div.hl', label), h('div.hv', val), sub ? h('div.hs', sub) : null, sp || null));
    const f = st.lastFps;
    t('Frame mixer', KM.engine.quiet ? fpsT + ' fps' : f + ' / ' + fpsT + ' fps', KM.engine.quiet ? 'adegan diam — render dihemat' : (nat().pgm ? 'mesin native' : 'mesin JS'), H.issues.some((x) => x.key === 'fps') ? 'warn' : '', spark(H.hist.fps, fpsT * 1.1, '#1ec26b'));
    if (s) {
      t('CPU PC', s.cpu == null ? '…' : s.cpu + '%', 'KLM ' + s.appCpu + '%', s.cpu >= 90 ? 'bad' : s.cpu >= 75 ? 'warn' : '', spark(H.hist.cpu, 100, '#3d8bff'));
      t('Memori KLM', (s.appMem >= 1024 ? (s.appMem / 1024).toFixed(2) + ' GB' : s.appMem + ' MB'), 'RAM bebas ' + (s.memFree / 1024).toFixed(1) + ' / ' + (s.memTotal / 1024).toFixed(0) + ' GB', s.memFree < 600 ? 'bad' : '', spark(H.hist.mem, 0, '#f5a623'));
      if (s.disk) { const rate = writeRate(); t('Disk rekaman', fmtGB(s.disk.free) + ' bebas', rate ? '± ' + fmtDur(s.disk.free / rate / 60) + ' lagi dengan rekaman sekarang' : s.disk.path, H.issues.some((x) => x.key === 'disk') ? (H.issues.find((x) => x.key === 'disk').lvl) : ''); }
    } else t('Sistem', 'Hanya di versi PC', 'CPU, memori & disk dipantau di aplikasi .exe');
    if (N.state === 'ready') t('GPU (mesin native)', N.ms ? N.ms.toFixed(1) + ' ms/frame' : '—', (N.adapter || 'GPU') + ' · batas ' + (1000 / fpsT).toFixed(1) + ' ms', N.ms > (1000 / fpsT) * 0.85 ? 'warn' : '');
    if (S.streaming) { const x = KM.rec.stats; t('Streaming', x ? x.bitrate : 'menyambung…', x ? 'kecepatan encoder ' + x.speed : '', H.issues.some((y) => y.key === 'enc' || y.key === 'net') ? 'warn' : ''); }
    const up = Math.round((Date.now() - H.started) / 1000);
    t('Berjalan', Math.floor(up / 3600) + ' j ' + Math.floor((up % 3600) / 60) + ' m', s ? 'aplikasi ' + Math.floor(s.up / 3600) + ' j ' + Math.floor((s.up % 3600) / 60) + ' m' : 'sesi tampilan ini');
    return out;
  }
  function report() {
    const s = H.sys, N = nat(), L = [];
    L.push('Laporan Kesehatan KLM ' + KM.version + ' — ' + new Date().toLocaleString('id-ID'));
    L.push('Output: ' + KM.settings.width + 'x' + KM.settings.height + ' ' + KM.settings.fps + 'fps, mode ' + (KM.settings.perf || 'seimbang') + ', fps sekarang ' + (KM.engine.quiet && !(N.pgm && N.fps) ? KM.settings.fps + ' (adegan diam: pratinjau dihemat ' + st.lastFps + ' fps, langsung penuh saat ada gerakan/rekam/stream)' : st.lastFps));
    const M = H.bootMain; if (M && M.shown) {
      const sec = (x) => (x ? (x / 1000).toFixed(1) : '–');
      L.push('Pembukaan (detik sejak proses dimulai): Electron siap ' + sec(M.ready) + ', server ' + sec(M.server) + ', muat halaman ' + sec(M.window2) + ', permintaan pertama ' + sec(M.firstReq) + (M.firstPath && M.firstPath !== '/' ? ' (' + M.firstPath + ')' : '') + ', halaman diminta ' + sec(M.indexReq) + '→terkirim ' + sec(M.indexSent) + ', diterima tampilan ' + sec(M.commit) + ', DOM ' + sec(M.dom) + ', bundle diminta ' + sec(M.bundleReq) + '→terkirim ' + sec(M.bundleSent) + ', tampil ' + sec(M.shown) + ' (' + (M.revealBy || '?') + '); ID perangkat ' + M.idMs + ' ms; proses utama macet maks ' + M.lagMax + ' ms pada ' + sec(M.lagAt) + ' dtk (total >200 ms: ' + M.lag200 + ' ms); proxy: ' + (M.proxyWhy || '?') + ' (siap ' + sec(M.proxy) + ' dtk)');
    }
    const B = KM.bootT; if (B && B.ready) L.push('Pembukaan: halaman→skrip ' + (B.script / 1000).toFixed(1) + ' dtk, penyiapan ' + ((B.ready - B.script) / 1000).toFixed(1) + ' dtk (' + Object.keys(B.st).map((k) => k + ' ' + B.st[k]).join(', ') + ' ms)' + (H.bootLf.n ? ', frame panjang saat membuka ' + H.bootLf.n + '× (maks ' + H.bootLf.max + ' ms, wajar)' : '') + (B.rtc != null ? ', WebRTC disiapkan ' + B.rtc + ' ms (total ' + (B.rtcAll || 0) + ' ms)' : ''));
    if (N.state) {
      const n = natS.length, pg = natS.filter((x) => x.pgm).length, pv = natS.filter((x) => x.pvw).length;
      const whys = {}; natS.forEach((x) => { if (!x.pgm && x.why) whys[x.why] = (whys[x.why] || 0) + 1; });
      L.push('Mesin native: ' + N.state + ' ' + (N.adapter || '') + ' fps=' + N.fps + ' ms=' + N.ms + (n ? ' — 5 menit terakhir Program native ' + Math.round(pg * 100 / n) + '%, Preview native ' + Math.round(pv * 100 / n) + '%' : '') + (Object.keys(whys).length ? ' (bukan native karena: ' + Object.entries(whys).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k + ' ' + Math.round(v * 100 / n) + '%').join(', ') + ')' : ''));
      if (N.gStats) { const g = N.gStats(); if (g.length) L.push('Jembatan native (M3): ' + g.map((x) => { const i = KM.getInput(x.inp); return (i ? KM.inputNum(i) + '. ' + i.title : x.inp) + ' [' + x.kind + '] ' + (x.ok ? 'tampil' : 'menunggu') + (x.raw ? ' kirim ' + (x.raw.sent || 0) + ' lewat ' + (x.raw.drop || 0) : '') + (x.err ? ' galat ' + x.err : ''); }).join(' • ')); }
      if (N.mixOn) { const A = KM.audio, nat = A && A.strips ? [...A.strips.values()].filter((x) => x.nat).map((x) => KM.inputNum(x.inp)) : [], m = N.lvl && N.lvl.get('#0');
        L.push('Mixer audio native: ' + (N.mixOn() ? 'aktif — dicampur mesin: ' + (nat.length ? 'input ' + nat.join(', ') : 'belum ada') + ', Master ' + (m ? (20 * Math.log10(Math.max(m[0], m[1], 1e-5))).toFixed(1) + ' dB' : '?') + (N.lvlFresh && !N.lvlFresh() ? ' (meter mesin tidak mengalir!)' : '') : 'mati' + (KM.settings.nativeMix === false ? ' (pengaturan)' : (KM.settings.masterFx || []).some((x) => x.on !== false) ? ' (rak efek Master aktif → Master dicampur KLM)' : '')) + (N.mixErr && N.mixErr.size ? ' — galat: ' + [...N.mixErr.values()].join('; ') : '') + (N.mixOn() && N.aoutSt ? ' • monitor headphone: ' + (KM.settings.monitorAudio ? (N.aoutSt.get(8) ? (N.aoutSt.get(8).ok ? 'mesin → ' + N.aoutSt.get(8).label : 'mesin GAGAL (' + (N.aoutSt.get(8).err || 'menunggu') + ')') : 'menunggu') : 'mati') + ' • LUFS: ' + (KM.loud && KM.loud.src === 'mesin' ? 'mesin' : 'tampilan') : '')); }
    }
    if (s) {
      L.push('CPU PC ' + s.cpu + '%, KLM ' + s.appCpu + '%, memori KLM ' + s.appMem + ' MB, RAM bebas ' + s.memFree + '/' + s.memTotal + ' MB');
      L.push('Proses: ' + s.procs.map((p) => p.name + (p.n > 1 ? '×' + p.n : '') + ' ' + p.cpu + '% ' + p.mem + 'MB').join(', '));
      if (s.disk) L.push('Disk rekaman ' + s.disk.path + ': bebas ' + fmtGB(s.disk.free) + ' dari ' + fmtGB(s.disk.total));
    }
    L.push('Input: ' + S.inputs.length + ' (' + S.inputs.map((i) => i.type).join(',') + '), rekam=' + S.recording + ' stream=' + S.streaming + ' mc=' + S.multicorder);
    if (H.sys && H.sys.streamLog && H.sys.streamLog.length) { // sebab live berhenti (ffmpeg / server live / tampilan dipulihkan)
      L.push('Catatan streaming terakhir:');
      H.sys.streamLog.forEach((l) => { const t = Date.parse(l.slice(0, 24)); L.push('  ' + (isNaN(t) ? '' : new Date(t).toLocaleString('id-ID', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' ') + l.slice(25, 400)); });
    }
    { const m = memKB(); if (m) L.push('Memori tampilan: JS ' + Math.round(m.js / 1024) + '/' + Math.round(m.jsTot / 1024) + ' MB, Blink (DOM, kanvas, gambar) ' + Math.round(m.blink / 1024) + '/' + Math.round(m.blinkTot / 1024) + ' MB'); }
    if (!memKB() && performance.memory) { const m = performance.memory, mb = (x) => Math.round(x / 1048576); const h0 = H.heap[0], h1 = H.heap[H.heap.length - 1]; L.push('Memori JS tampilan: ' + mb(m.usedJSHeapSize) + '/' + mb(m.totalJSHeapSize) + ' MB (batas ' + mb(m.jsHeapSizeLimit) + ' MB)' + (h0 && h1 && h1.t > h0.t ? ', perubahan ' + (h1.u >= h0.u ? '+' : '') + mb(h1.u - h0.u) + ' MB/' + Math.round((h1.t - h0.t) / 1000) + ' dtk' : '')); }
    if (N.state && N.utcState) { const u = N.utcState(); if (u.want || u.err) { const lay = String(u.ulay || '').split(/[ ,]/).filter((x) => x && x !== '-'); L.push('Grafis UTC native: ' + (u.err ? 'galat ' + u.err : 'aktif') + ', tampil: ' + (lay.join(',') || '-') + ', siap: ' + (u.ready.join(',') || '-') + (lay.some((x) => !u.ready.includes(x)) ? ', BELUM siap: ' + lay.filter((x) => !u.ready.includes(x)).join(',') : '')); } }
    if (KM.utc && KM.utc.layerInfo) { // ukuran halaman grafis offscreen: harus = output (bila tidak, Windows sempat memotong jendelanya)
      const W = KM.settings.width, Hh = KM.settings.height, ls = KM.utc.layerInfo().filter((l) => l.started && l.tex && l.id !== 'score');
      if (ls.length) { const bad = ls.filter((l) => l.tex[0] !== W || l.tex[1] !== Hh); L.push('Grafis UTC ukuran halaman: ' + (bad.length ? bad.map((l) => l.id + ' ' + l.tex.join('×')).join(', ') + ' ≠ output ' + W + '×' + Hh + ' (otomatis dikembalikan)' : 'sesuai output ' + W + '×' + Hh + ' (' + ls.map((l) => l.id).join(',') + ')')); }
    }
    { // KLMCAM → mesin native: per kamera, agar terlihat kenapa Program tidak digambar native
      const cams = S.inputs.filter((i) => i.type === 'klmcam');
      if (cams.length && N.state) {
        const kid = (i) => 'k' + String(i.id).replace(/[^\w]/g, '').slice(0, 30), now = Date.now();
        L.push('KLMCAM native: ' + (N.kWant && N.kWant() ? 'aktif' : 'tidak aktif (mesin native ' + (KM.settings.nativeEngine === true ? 'on' : 'off') + ', KLMCAM native ' + (KM.settings.nativeKlmcam === false ? 'off' : 'on') + ', MediaStreamTrackProcessor ' + (window.MediaStreamTrackProcessor ? 'ada' : 'tidak ada') + ')') + ' — ' +
          cams.map((i) => { const k = N.kcams && N.kcams.get(kid(i)); const peer = i.rt.camId && KM.link.peers.get(i.rt.camId); return KM.inputNum(i) + '. ' + (peer ? '' : '(HP belum tersambung) ') + (!k ? 'belum diteruskan' : k.err ? 'galat: ' + k.err : k.ok ? 'ok ' + k.w + 'x' + k.h + (k.dxva ? ' GPU' : '') + (now - k.last > 30000 ? ' (frame terakhir ' + Math.round((now - k.last) / 1000) + ' dtk lalu)' : '') : 'menunggu frame dari mesin') + (k && k.raw ? ' [' + Object.entries(k.raw).slice(0, 5).map(([a, b]) => a + '=' + b).join(' ') + (k.raw.sw ? ' HP ' + k.raw.sw + 'x' + k.raw.sh + ' ' + (k.raw.fmt || '') : '') + (k.raw.rch ? ' resolusi HP berubah ' + k.raw.rch + '×/mnt' : '') + (k.raw.cch ? ' tafsiran warna berganti ' + k.raw.cch + '×/mnt' : '') + (k.raw.cs ? ' warna ' + k.raw.cs : '') + (k.raw.ooo ? ' frame tertukar urutan dibuang ' + k.raw.ooo : '') + ']' : ''); }).join('; '));
      }
    }
    { // video / daftar putar: posisi elemen, status, sumber suara (elemen / mesin native) + status mesin audio
      const md = S.inputs.filter((i) => KM.inputs.isPlayable && KM.inputs.isPlayable(i) && i.type !== 'replay').map((i) => [i, KM.inputs.media(i)]).filter(([, m]) => m && 'currentTime' in m);
      if (md.length) { const A = KM.audio; L.push('Media: ' + md.map(([i, m]) => KM.inputNum(i) + '. ' + (m.currentTime || 0).toFixed(1) + '/' + (isFinite(m.duration) ? m.duration.toFixed(0) : '?') + ' dtk ' + (m.paused ? 'jeda' : 'jalan') + ' rs' + m.readyState + (m.error ? ' GALAT ' + m.error.code : '') + (KM.inputs.isPlaying(i) ? '' : ' (KLM: berhenti)') + ', suara ' + (i.rt.nAudio || (KM.nengine && KM.nengine.audioIdOf && KM.nengine.audioIdOf(i)) ? 'mesin native' : 'elemen')).join('; ') + (A && A.ctx ? ' • mesin audio ' + A.ctx.state + ' ' + A.ctx.sampleRate + ' Hz' : '')); }
    }
    { // kamera HP: exposure (kecerahan) — mode, shutter/ISO, berapa kali ISO diubah per menit, listrik 50/60 Hz, fps kamera
      const ph = S.inputs.filter((i) => i.type === 'klmcam' && i.rt.camId).map((i) => [i, KM.link.peers.get(i.rt.camId)]).filter(([, p]) => p && p.info);
      if (ph.length) L.push('KLMCAM kamera HP: ' + ph.map(([i, p]) => { const f = p.info, o = f.opt || {}, ae = f.ae || {};
        return KM.inputNum(i) + '. ' + (f.w || '?') + 'x' + (f.h || '?') + ' ' + (f.capFps || f.fps || '?') + '/' + (f.want || '?') + 'fps, shutter ' + (o.shutter || '?') + (f.shutter ? ' (' + f.shutter + ' ISO ' + f.iso + ')' : '') + ', listrik ' + (o.hz || '?') + 'Hz, exposure ' + (ae.mode === 'klm' ? 'KLM' : ae.mode === 'terang' ? 'HP (tempat terang)' : ae.mode ? 'HP' : '?') + (ae.chg != null ? ', ISO diubah ' + ae.chg + '×/mnt' : '') + (f.hitch ? ', tersendat ' + f.hitch + '×/mnt' : '') + (f.app ? ', ' + (f.app.apk ? 'APK ' + f.app.apk : 'browser') + ' r' + f.app.rev + ', orientasi ' + f.app.orient : ae.chg != null ? ', halaman kamera r2' : ', HALAMAN KAMERA VERSI LAMA (perbarui aplikasi HP)'); }).join('; '));
    }
    { const HH = KM.link && KM.link.host; if (HH && KM.settings.camProcess !== false && KM.isElectron) { const hi = KM.state.inputs.filter((i) => i.rt.host); L.push('Proses kamera terpisah (KLMCAM/Call): ' + (HH.avail ? 'aktif' : 'belum aktif') + (hi.length ? ' — memegang ' + hi.map((i) => 'input ' + KM.inputNum(i) + ' (' + ((KM.link.peers.get(i.rt.camId) || {}).state || '?') + ')').join(', ') : '')); } }
    { const NL = KM.link && KM.link.net; if (NL && NL.room) { const st = NL.room.stats ? NL.room.stats() : null; L.push('KLMCAM internet (NetLink): broker tersambung ' + (NL.online || 0) + (st ? ', diterima ' + st.msg + ' pesan / ' + st.pk + ' paket / ' + Math.round(st.bytes / 1024) + ' KB sejak aktif, paling banyak ' + st.maxPk + ' paket dalam satu pesan' : '')); } }
    if (S.streaming && KM.rec.stats) L.push('Streaming: ' + KM.rec.stats.bitrate + ' speed ' + KM.rec.stats.speed);
    if (S.streaming && KM.rec.br) { const B = KM.rec.br, lm = KM.rec.brLimits(); L.push('Bitrate: encoder ' + B.cur + ' kbps' + (B.out ? ', terkirim ' + B.out + ' kbps' : '') + ', antrean ' + (B.qs || 0).toFixed(1) + ' dtk (' + (B.state || '-') + ')' + (B.auto ? ', dinamis ' + lm.min + '–' + lm.max + ' kbps' + (B.capEst ? ', perkiraan upload ' + B.capEst + ' kbps' : '') : '') + (B.unsupported ? ', ENCODER MENOLAK ubah bitrate' : '') + (B.hist.length > 1 ? ' • riwayat: ' + B.hist.slice(-8).map((x) => x[2] + ' ' + x[1]).join(', ') : '')); }
    { const lu = S.inputs.filter((i) => i.cc && i.cc.on && (i.cc.lut || i.cc.sharp || i.cc.exp || i.cc.temp || i.cc.tint)); if (lu.length) L.push('Warna: ' + lu.map((i) => KM.inputNum(i) + (i.cc.lut ? ' LUT ' + KM.lut.name(i.cc.lut, i) + ' ' + Math.round((i.cc.lutAmt == null ? 1 : i.cc.lutAmt) * 100) + '%' : '') + (i.cc.sharp ? ' tajam ' + Math.round(i.cc.sharp * 100) + '%' : '') + (i.cc.exp ? ' EV ' + i.cc.exp : '') + (i.cc.temp || i.cc.tint ? ' WB ' + (i.cc.temp || 0) + '/' + (i.cc.tint || 0) : '')).join('; ')); }
    L.push('Masalah aktif: ' + (H.issues.length ? H.issues.map((x) => x.title).join(' | ') : 'tidak ada'));
    if (H.hiddenLf) L.push('Frame saat jendela diperkecil / tidak digambar (bukan tersendat, tidak dihitung): ' + H.hiddenLf);
    { const lf = H.lf.filter((x) => x.t > Date.now() - 300000); L.push('Kelancaran tampilan 5 menit terakhir: ' + (lf.length ? lf.length + ' frame >50 ms (' + lf.filter((x) => x.d >= 120).length + ' di atas 120 ms, terpanjang ' + Math.max(...lf.map((x) => x.d)) + ' ms)' : 'mulus, tidak ada frame >50 ms')); }
    if (H.jank.length) { L.push('Frame panjang (>120 ms) terakhir:'); H.jank.slice(-25).forEach((j) => L.push('  ' + new Date(j.t).toLocaleTimeString('id-ID') + ' ' + j.d + 'ms (blok ' + j.blk + ', layout paksa ' + j.lay + ')' + (j.act ? ' aksi="' + j.act + '"' : '') + (j.gc ? ' GC? memori JS turun ' + j.gc + ' MB' : '') + (j.sc.length ? ' | ' + j.sc.join(' ; ') : '') + (j.msg ? ' | ' + j.msg : ''))); }
    L.push('Catatan:'); H.log.slice(-40).forEach((x) => L.push('  ' + new Date(x.t).toLocaleTimeString('id-ID') + ' [' + x.lvl + '] ' + x.msg));
    return L.join('\n');
  }
  H.report = report;
  H.open = function () {
    if (panel) return;
    const grid = h('div.hgrid'), issues = h('div.hiss'), log = h('div.hlog');
    const body = h('div.hpanel', grid, h('h4', 'Masalah aktif'), issues, h('h4', 'Catatan kejadian'), log);
    const m = KM.ui.modal(h('span', KI.el('activity'), ' Kesehatan sistem'), body, [
      { label: 'Salin laporan', fn: async () => { try { await navigator.clipboard.writeText(report()); KM.toast('Laporan kesehatan disalin — tempel ke chat untuk diperiksa', 'ok'); } catch (e) { KM.toast('Gagal menyalin', 'warn'); } return false; } },
      { label: 'Tutup', cls: 'pri' }], 'health');
    panel = { update() {
      grid.replaceChildren(...tiles());
      issues.replaceChildren(...(H.issues.length ? H.issues.map((x) => h('div.hi.' + x.lvl, h('b', x.title), h('div', x.tip))) : [h('div.hok', KI.el('check'), ' Tidak ada masalah — siap siaran.')]));
      const lg = H.log.slice(-30).reverse();
      log.replaceChildren(...(lg.length ? lg.map((x) => h('div.hle.' + x.lvl, h('span', new Date(x.t).toLocaleTimeString('id-ID')), x.msg)) : [h('div.muted', 'Belum ada kejadian.')]));
    } };
    m.onclose = () => { panel = null; };
    panel.update();
  };
  // delegasi: tidak bergantung pada urutan muat skrip / DOMContentLoaded
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#st-health')) H.open(); });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.id === 'st-health') { e.preventDefault(); H.open(); } });
  addLog('info', 'KLM dibuka');
})(window.KM);
