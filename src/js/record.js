/* KLM - Rekam (MP4/WebM), Streaming (RTMP/RTMPS/SRT multi-tujuan via ffmpeg), MultiCorder, Snapshot */
'use strict';
(function (KM) {
  const S = KM.state;
  const R = KM.rec = { recT0: 0, streamT0: 0, stats: null, mc: [] };
  // fps tinggi butuh bitrate lebih besar agar gerakan tetap tajam (60 fps ≈ 1,5×, 120 fps = 2×)
  R.fpsScale = () => { const f = KM.settings.fps || 30; return f > 30 ? Math.min(2, 0.5 + f / 60) : 1; };

  function pickMime(pref) {
    // utamakan H.264 (kompatibel dengan editor video), lalu AAC bila tersedia
    const list = {
      mp4: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.4d0028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus'],
      webm: ['video/webm;codecs=h264,opus', 'video/x-matroska;codecs=avc1,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    };
    const order = pref === 'webm' ? list.webm.concat(list.mp4, ['video/mp4']) : list.mp4.concat(list.webm.slice(0, 2), ['video/mp4'], list.webm.slice(2));
    return order.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  R.pickMime = pickMime;
  const ext = (mime) => (mime.startsWith('video/mp4') ? 'mp4' : mime.includes('matroska') ? 'mkv' : 'webm');

  function mixStream(audioBus) {
    const v = KM.engine.programStream().getVideoTracks();
    const bus = audioBus || ({ A: 'A', B: 'B' }[KM.settings.recSource] || 'M');
    const a = KM.audio.streamOf(bus).getAudioTracks();
    return new MediaStream([...v, ...a]);
  }

  /** penulis file: Electron → langsung ke disk; browser → kumpulkan lalu unduh */
  async function makeWriter(name, folderKind) {
    if (KM.isElectron) {
      const folder = await KM.defaultFolder(folderKind || 'rec');
      const path = KM.joinPath(folder, name);
      const id = await window.klm.invoke('file:open-writer', path);
      let q = Promise.resolve();
      return {
        path,
        write: (blob) => { q = q.then(async () => window.klm.send('file:write-chunk', id, await blob.arrayBuffer())); },
        close: async () => { await q; await window.klm.invoke('file:close-writer', id); return path; }
      };
    }
    const chunks = [];
    return { path: name, write: (b) => chunks.push(b), close: async () => { KM.downloadBlob(new Blob(chunks), name); return name; } };
  }

  // ---------- REKAM ----------
  // output native (mesin video native): Program dikodekan langsung di GPU, kanvas Program JS tidak perlu dicat
  const nativeOk = () => !!(KM.nengine && KM.nengine.outWhy && KM.isElectron && KM.nengine.outWhy() === '');
  // mesin native sedang menyala / mulai ulang saat tombol ditekan → tunggu sebentar (maks. 12 dtk) supaya tetap lewat mesin
  async function nativeWait() {
    const N = KM.nengine; if (!KM.isElectron || !N || N.available === false || nativeOk() || N.state === 'off' || /^gagal/.test(N.state || '')) return;
    KM.toast('Menunggu mesin native siap…', 'info', 3000);
    for (let i = 0; i < 48 && !nativeOk(); i++) await new Promise((r) => setTimeout(r, 250));
  }
  R.startRecording = async function (opt) {
    if (S.recording) return true;
    if (!(opt && opt.nativeOnly)) await nativeWait();
    if (opt && opt.nativeOnly && !nativeOk()) return false;
    if (nativeOk()) {
      try {
        const name = 'KLM-' + KM.stamp() + '.mp4', folder = await KM.defaultFolder('rec'), path = KM.joinPath(folder, name);
        const oo = { path, vk: KM.settings.recVideoKbps * R.fpsScale(), ak: KM.settings.recAudioKbps, bus: { A: 'A', B: 'B' }[KM.settings.recSource] || 'M' };
        let x;
        if (KM.settings.recCodec === 'hevc') { // HEVC bila encoder GPU ada; bila tidak, otomatis H.264
          try { x = await KM.nengine.outStart('file-hevc', oo); } catch (e) { KM.toast('HEVC tidak tersedia di PC ini (' + e.message + ') — merekam H.264', 'warn', 6000); }
        }
        if (!x) x = await KM.nengine.outStart('file', oo);
        x.path = path;
        x.onEnd = (y) => { if (R.recNative !== y.id) return; R.recNative = null; S.recording = false; R.lastRecording = path; KM.changed('rec');
          // berhenti tanpa diminta (mis. mesin native mulai ulang): file sejauh ini aman (MP4 terfragmentasi) → lanjut otomatis ke file baru
          KM.toast('⚠ Rekaman terputus' + (y.err ? ' (' + y.err + ')' : '') + ' — tersimpan: ' + path + '. Melanjutkan ke file baru…', 'warn', 8000);
          recResume(); };
        R.recNative = x.id; R.recT0 = Date.now(); S.recording = true;
        R.recDone = new Promise((r) => { R.recDoneRes = r; });
        KM.toast('● Merekam (mesin native, ' + (x.hw ? 'GPU ' : '') + (x.enc || 'H.264') + ') ke ' + name, 'rec');
        KM.changed('rec');
        return true;
      } catch (e) { R.nativeErr = e.message; if (opt && opt.nativeOnly) return false; KM.toast('Rekam native gagal (' + e.message + ') — memakai perekam biasa', 'warn', 6000); }
    }
    const mime = pickMime(KM.settings.recFormat);
    if (!mime) { KM.toast('Browser tidak mendukung perekaman', 'err'); return false; }
    const name = 'KLM-' + KM.stamp() + '.' + ext(mime);
    const w = await makeWriter(name, 'rec');
    const mr = new MediaRecorder(mixStream(), { mimeType: mime, videoBitsPerSecond: Math.round(KM.settings.recVideoKbps * 1000 * R.fpsScale()), audioBitsPerSecond: KM.settings.recAudioKbps * 1000 });
    mr.ondataavailable = (e) => { if (e.data && e.data.size) w.write(e.data); };
    let recRes; R.recDone = new Promise((r) => { recRes = r; }); // selesai = file sudah ditutup di disk
    mr.onstop = async () => { let p = ''; try { p = await w.close(); KM.toast('Rekaman tersimpan: ' + p, 'ok', 5000); R.lastRecording = p; KM.changed('rec'); } finally { recRes(p); } };
    mr.onerror = (e) => KM.toast('Error rekam: ' + (e.error && e.error.message), 'err');
    mr.start(1000);
    R.recorder = mr; R.recT0 = Date.now(); S.recording = true;
    KM.toast('● Merekam ke ' + name, 'rec');
    KM.changed('rec');
    return true;
  };
  // rekaman yang terputus sendiri dilanjutkan ke file baru (tunggu mesin native siap ±15 dtk; bila tidak kembali → perekam biasa)
  let recResBusy = false;
  async function recResume() {
    if (recResBusy) return; recResBusy = true; R.recResuming = true;
    try {
      for (let n = 0; n < 8 && R.recResuming && !S.recording; n++) {
        const okEng = await engineSettled(() => !R.recResuming);
        if (!R.recResuming || S.recording) break;
        if (await R.startRecording({ nativeOnly: okEng && n < 5 })) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
    } catch (e) { KM.toast('Rekaman tidak bisa dilanjutkan otomatis: ' + e.message, 'err', 8000); }
    finally { recResBusy = false; R.recResuming = false; }
  }
  R.stopRecording = function () {
    R.recResuming = false; // operator menekan stop saat rekaman sedang dilanjutkan
    if (!S.recording) return true;
    if (R.recNative) {
      const id = R.recNative, x = KM.nengine.outs.get(id), path = x && x.path; R.recNative = null; S.recording = false; KM.changed('rec');
      KM.nengine.outStop(id).then((y) => { KM.toast('Rekaman tersimpan: ' + path + (y && y.frames ? ' (' + y.frames + ' frame' + (y.skipped ? ', ' + y.skipped + ' terlewat' : '') + ')' : ''), 'ok', 5000); R.lastRecording = path; KM.changed('rec'); if (R.recDoneRes) R.recDoneRes(path); });
      return true;
    }
    try { R.recorder.stop(); } catch (e) {}
    R.recorder = null; S.recording = false; KM.changed('rec');
    return true;
  };
  R.toggleRecording = () => (S.recording || R.recResuming ? R.stopRecording() : R.startRecording());

  // ---------- ENCODER HARDWARE (dideteksi sekali) ----------
  R.encoders = null;
  R.detectEncoders = async function () {
    if (R.encoders) return R.encoders;
    try { R.encoders = await (await fetch('/hub/encoders')).json(); } catch (e) { R.encoders = { best: 'x264' }; }
    return R.encoders;
  };
  const H264_WEBM = ['video/webm;codecs=h264,opus', 'video/x-matroska;codecs=avc1,opus'];

  /** buka koneksi WebSocket ke hub + MediaRecorder program → ffmpeg */
  /** KLM Native N1: output mesin lewat pipa (SRT / NDI) bila mesin native siap & semua input bisa native; null = jalur biasa */
  async function natOut(w, h, vk, ak) {
    const N = KM.nengine;
    if (!KM.isElectron || !N || !N.outStart || !N.outWhy || N.outWhy()) return null;
    const ww = w ? w & ~1 : 0, hh = h ? h & ~1 : 0;
    try { return await N.outStart('pipe', { vk, ak, cbr: true, w: ww, h: hh }); } catch (e) { console.warn('[rec] output pipa native', e); return null; }
  }
  R.natOut = natOut;
  function openHubOut(kind, init, onMsg) {
    return new Promise((resolve) => {
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/hub/out');
      ws.binaryType = 'arraybuffer';
      let done = false;
      ws.onopen = () => ws.send(JSON.stringify(Object.assign({ kind }, init)));
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch (x) { return; }
        if (!done && (m.t === 'started' || m.t === 'error')) { done = true; resolve({ ws, ok: m.t === 'started', msg: m.msg }); }
        onMsg && onMsg(m);
      };
      ws.onerror = () => { if (!done) { done = true; resolve({ ok: false, msg: 'Hub media tidak tersedia (jalankan versi PC atau npm run web)' }); } };
      ws.onclose = () => onMsg && onMsg({ t: 'closed' });
    });
  }
  function pipeRecorder(ws, stream, mime, vbps, slice) {
    const opts = { mimeType: mime, videoBitsPerSecond: vbps, audioBitsPerSecond: 192000 };
    opts.videoKeyFrameIntervalDuration = 2000;
    const mr = new MediaRecorder(stream, opts);
    mr.ondataavailable = async (e) => {
      if (!e.data || !e.data.size || ws.readyState !== 1) return;
      if (ws.bufferedAmount > 16e6) { R.dropped = (R.dropped || 0) + 1; return; } // jaringan lambat: jangan menumpuk memori
      ws.send(await e.data.arrayBuffer());
    };
    mr.start(slice || 100);
    return mr;
  }

  // ---------- STREAMING ----------
  // ---------- LIVE BERTAHAN SAAT TAMPILAN DIPULIHKAN ----------
  // Tujuan live yang sedang berjalan dicatat di sessionStorage (hilang saat aplikasi ditutup). Bila tampilan KLM berhenti /
  // dimuat ulang otomatis (#pulih) di tengah live: siaran native diambil alih tanpa putus; jalur biasa dilanjutkan lagi ke
  // tujuan yang sama (YouTube/Facebook melanjutkan siaran yang sama bila tersambung lagi dalam waktu singkat).
  const RUN = 'klm-live-run';
  const runGet = () => { try { return JSON.parse(sessionStorage.getItem(RUN) || 'null'); } catch (e) { return null; } };
  const runSet = (o) => { try { if (o) sessionStorage.setItem(RUN, JSON.stringify(o)); else sessionStorage.removeItem(RUN); } catch (e) {} };
  setInterval(() => { if (!S.streaming) return; const r = runGet(); if (r) { r.t = Date.now(); runSet(r); } }, 5000);
  R.resumeAfterRecover = async function () {
    const run = runGet(); if (!run || !run.dests || !run.dests.length) return;
    if (Date.now() - run.t > 120000) { runSet(null); return; } // terlalu lama — jangan menyiarkan diam-diam
    const N = KM.nengine, wantNative = KM.isElectron && N && KM.settings.nativeEngine === true && N.available !== false;
    for (let i = 0; i < 30 && wantNative && N.state !== 'ready' && !S.streaming; i++) await new Promise((r) => setTimeout(r, 500)); // mesin native menyala ±3 dtk setelah buka
    if (!S.streaming && wantNative && N.state === 'ready') await R.adoptOuts();
    if (S.streaming) return; // siaran native diambil alih tanpa putus
    KM.toast('Tampilan KLM dipulihkan — melanjutkan live ke tujuan yang sama…', 'warn', 6000);
    await R.startStreaming({ resume: run });
  };
  R.startStreaming = async function (opt) {
    if (S.streaming) return true;
    const sc = KM.settings.stream;
    if (R.starting) return false;
    let dests;
    const resume = opt && opt.resume;
    if (resume) { dests = resume.dests; if (KM.live && KM.live.restoreSession && resume.live) KM.live.restoreSession(resume.live); }
    else if (KM.live) { // akun live (panel Live): bisa banyak akun, judul/deskripsi/thumbnail via API
      R.starting = true;
      let p = null; try { p = await KM.live.prepare(); } finally { R.starting = false; }
      if (!p) return false;
      dests = p.dests;
    } else {
      dests = sc.destinations.filter((d) => d.enabled && (d.url || '').trim()).map((d) => ({ enabled: true, url: joinKey(d.url.trim(), (d.key || '').trim()) }));
      if (!dests.length) { KM.toast('Isi URL & stream key dulu di Pengaturan Streaming', 'warn'); KM.ui && KM.ui.openSettings('stream'); return false; }
    }
    if (!(opt && opt.nativeOnly)) await nativeWait();
    if (opt && opt.nativeOnly && !nativeOk()) return false;
    if (nativeOk()) { // output native: MPEG-TS H.264+AAC dari mesin native → ffmpeg -c copy
      const cfgN = { encoder: 'copy', inputFormat: 'mpeg', videoBitrate: sc.videoBitrate, audioBitrate: sc.audioBitrate, fps: KM.settings.fps, destinations: dests };
      // KLM Native N2: live HEVC / AV1 (Enhanced RTMP — YouTube): video mesin dienkode ulang dengan encoder GPU yang tersedia
      if (sc.vcodec === 'hevc' || sc.vcodec === 'av1') {
        const e = await R.detectEncoders(), ve = e[sc.vcodec];
        if (ve) cfgN.vcodecEnc = ve; else KM.toast((sc.vcodec === 'av1' ? 'AV1' : 'HEVC') + ' tidak tersedia di PC ini (perlu GPU yang mendukung) — live memakai H.264', 'warn', 7000);
      }
      let rN = null, xN = null;
      try {
        rN = await openHubOut('stream', { cfg: cfgN, native: true }, nativeMsg(sc));
        if (!rN.ok) throw new Error(rN.msg || 'hub');
        xN = await KM.nengine.outStart('ts', { vk: sc.videoBitrate, ak: sc.audioBitrate, cbr: true, bus: 'M' });
        xN.onEnd = nativeEnd;
        try { rN.ws.send(JSON.stringify({ kind: 'bind', out: xN.id })); } catch (e) {} // hub tahu output mesin mana yang dikirimnya
        S.streaming = true; R.streamWs = rN.ws; R.streamNative = xN.id; R.streamer = null;
        R.streamT0 = Date.now(); R.streamEncoder = 'native';
        runSet({ t: Date.now(), dests, live: KM.live && KM.live.session ? KM.live.session : null }); R.nativeDests = dests.slice();
        brReset(sc.videoBitrate);
        KM.toast('● LIVE — streaming dimulai (mesin native, ' + (xN.hw ? 'GPU ' : '') + (xN.enc || 'H.264') + ')', 'rec', 4000);
        KM.changed('stream');
        return true;
      } catch (e) {
        try { if (rN && rN.ws) { if (rN.ws.readyState === 1) rN.ws.send(JSON.stringify({ kind: 'stop', why: 'output native gagal dimulai' })); rN.ws.close(); } } catch (x) {}
        R.nativeErr = e.message;
        if (opt && opt.nativeOnly) return false; // dilanjutkan otomatis: coba lagi lewat mesin, jangan jatuh ke jalur tampilan
        KM.toast('Streaming native gagal (' + e.message + ') — memakai jalur biasa', 'warn', 6000);
      }
    }
    const h264 = H264_WEBM.find((m) => MediaRecorder.isTypeSupported(m));
    const mime = h264 || 'video/webm;codecs=vp8,opus';
    let encoder = sc.encoder || 'auto';
    if (encoder === 'auto') encoder = h264 ? 'copy' : (await R.detectEncoders()).best;
    if (encoder === 'copy' && !h264) encoder = (await R.detectEncoders()).best;
    const copy = encoder === 'copy';
    const vbps = copy ? sc.videoBitrate * 1000 : Math.round(Math.max(sc.videoBitrate * 2500, 8000000) * R.fpsScale());
    const cfg = { encoder, preset: sc.preset, videoBitrate: sc.videoBitrate, audioBitrate: sc.audioBitrate, fps: KM.settings.fps, destinations: dests };
    const gen = ++plainGen;
    const r = await openHubOut('stream', { cfg }, plainMsg(gen));
    if (!r.ok) { KM.toast('Gagal streaming: ' + r.msg, 'err', 6000); if (KM.live) KM.live.finish(); return false; }
    S.streaming = true;
    R.streamWs = r.ws;
    R.streamer = pipeRecorder(r.ws, mixStream('M'), mime, vbps, 100);
    R.streamT0 = Date.now(); R.streamEncoder = encoder;
    runSet({ t: Date.now(), dests, live: KM.live && KM.live.session ? KM.live.session : null });
    R.plain = { cfg, mime, copy };
    brReset(sc.videoBitrate);
    KM.toast('● LIVE — streaming dimulai (encoder: ' + ({ copy: 'H.264 langsung / ringan', nvenc: 'NVIDIA', qsv: 'Intel QuickSync', amf: 'AMD', x264: 'x264 CPU' }[encoder] || encoder) + ')', 'rec', 4000);
    KM.changed('stream');
    return true;
  };
  // pesan hub untuk siaran native (dipakai saat mulai & saat tampilan dimuat ulang lalu mengambil alih siaran yang masih jalan)
  const nativeMsg = (sc) => (m) => {
    if (m.t === 'dest') KM.emit('stream-dest', m);
    else if (m.t === 'net') brNet(m);
    else if (m.t === 'stats') { m.bitrate = (BR.out || BR.cur + (sc.audioBitrate || 160)) + 'kbits/s'; R.stats = m; KM.emit('stream-stats', m); }
    else if (m.t === 'log') { R.log = ((R.log || '') + m.msg).slice(-6000); KM.emit('stream-log', m.msg); }
    else if ((m.t === 'ended' || m.t === 'closed') && S.streaming && R.streamNative) autoResume('pengirim siaran berhenti');
  };
  const nativeEnd = (y) => { if (R.streamNative === y.id && S.streaming) autoResume(y.err || 'output mesin berhenti'); };
  // tunggu mesin native benar-benar siap lagi: output bisa berhenti SEBELUM kabar "mesin berhenti" tiba (status masih "ready"),
  // jadi beri jeda dulu, lalu tunggu status siap (maks. ±20 dtk). true = mesin siap.
  async function engineSettled(stop) {
    const N = KM.nengine; if (!N || N.available === false) return false;
    await new Promise((r) => setTimeout(r, 1500));
    for (let i = 0; i < 40 && !(stop && stop()); i++) { if (N.state === 'ready' && N.outWhy && N.outWhy() === '') return true; await new Promise((r) => setTimeout(r, 500)); }
    return N.state === 'ready';
  }
  // SRT / NDI yang berhenti tanpa diminta (mesin mulai ulang, hub tertutup) dinyalakan lagi otomatis
  const OR = R.outRes = {};
  async function outResume(name, start, isOn, why) {
    if (OR[name]) return; OR[name] = { why, stop: false }; const me = OR[name];
    KM.toast('⚠ ' + name + ' terputus (' + why + ') — menyambung ulang otomatis…', 'warn', 6000);
    try {
      for (let n = 0; n < 20 && !me.stop && !isOn(); n++) {
        await engineSettled(() => me.stop);
        if (me.stop) break;
        try { if (await start()) break; } catch (e) {}
        await new Promise((r) => setTimeout(r, Math.min(15000, 2000 * (n + 1))));
      }
      if (isOn()) KM.toast('● ' + name + ' tersambung lagi', 'ok', 4000);
    } finally { if (OR[name] === me) delete OR[name]; }
  }
  R.outResumeStop = (name) => { if (OR[name]) OR[name].stop = true; };
  // ---------- LIVE TIDAK BOLEH BERHENTI SENDIRI ----------
  // Siaran yang terputus TANPA diminta operator (mesin native mulai ulang, pengirim ffmpeg berhenti, tampilan lama kehilangan
  // koneksi) dilanjutkan otomatis ke tujuan yang sama — YouTube/Facebook melanjutkan siaran yang sama bila tersambung lagi dalam
  // waktu singkat. Siaran YouTube/Facebook yang dibuat lewat API TIDAK diakhiri. Hanya tombol stop yang menghentikan live.
  const AR = R.autoRes = { busy: false, tries: [], last: '' };
  async function autoResume(why) {
    if (!S.streaming || AR.busy) return;
    const run = runGet(), dests = (R.nativeDests && R.nativeDests.length ? R.nativeDests : (run && run.dests)) || [];
    if (!dests.length) { KM.toast('Streaming terputus (' + why + ')', 'err', 7000); R.stopStreaming(true); return; }
    const now = Date.now(); AR.tries = AR.tries.filter((t) => now - t < 600000); AR.tries.push(now); AR.last = why;
    AR.busy = true;
    try {
      // bongkar siaran lama TANPA mengakhiri siaran API & tanpa menghapus catatan tujuan
      S.streaming = false;
      if (R.streamNative) { const id = R.streamNative; R.streamNative = null; try { KM.nengine.outStop(id); } catch (e) {} }
      try { R.streamer && R.streamer.stop(); } catch (e) {}
      const sw = R.streamWs; R.streamWs = null; R.streamer = null;
      try { if (sw && sw.readyState === 1) sw.send(JSON.stringify({ kind: 'stop', why: 'dilanjutkan otomatis: ' + why })); sw && sw.close(); } catch (e) {}
      KM.changed('stream');
      KM.toast('⚠ Siaran terputus (' + why + ') — menyambung ulang otomatis…', 'warn', 6000);
      const resume = { dests, live: KM.live && KM.live.session ? KM.live.session : (run && run.live) };
      for (let n = 0; n < 40 && !S.streaming; n++) {
        if (AR.stopReq) break;
        // mesin native sedang mulai ulang → tunggu siap, lalu lanjut lewat mesin. Jalur cadangan (tampilan) hanya bila mesin tidak
        // kembali setelah beberapa kali percobaan
        const okEng = await engineSettled(() => AR.stopReq);
        if (AR.stopReq) break;
        try { if (await R.startStreaming({ resume, nativeOnly: okEng && n < 6 })) break; } catch (e) { console.warn('[KLM] lanjut live', e); }
        await new Promise((r) => setTimeout(r, Math.min(15000, 2000 * (n + 1))));
      }
      if (S.streaming) KM.toast('● LIVE dilanjutkan otomatis', 'rec', 5000);
      else if (!AR.stopReq) { runSet(null); KM.toast('Live tidak bisa dilanjutkan otomatis — cek internet / stream key, lalu tekan Stream lagi', 'err', 10000); }
    } finally { AR.busy = false; AR.stopReq = false; }
  }
  R.autoResume = autoResume;
  /** tampilan baru dimuat (dipulihkan otomatis / proses tampilan sempat berhenti): siaran & rekaman native yang masih
   *  berjalan di mesin diambil alih lagi — live di YouTube/Facebook tidak terputus, rekaman bisa dihentikan & tersimpan */
  R.adoptOuts = function () { if (!R._adopting) R._adopting = adoptOuts().finally(() => { R._adopting = null; }); return R._adopting; };
  async function adoptOuts() {
    if (!KM.isElectron || !KM.nengine || !KM.nengine.adoptOut) return;
    let list = []; try { list = (await window.klm.invoke('nengine:outs')) || []; } catch (e) { return; }
    for (const o of list) {
      if (KM.nengine.outs.has(o.id)) continue;
      if (o.kind === 'file' && !S.recording) {
        const x = KM.nengine.adoptOut(o, { bus: { A: 'A', B: 'B' }[KM.settings.recSource] || 'M' }); x.path = o.path;
        x.onEnd = (y) => { if (R.recNative !== y.id) return; R.recNative = null; S.recording = false; KM.toast('Rekaman native berhenti' + (y.err ? ': ' + y.err : '') + ' — tersimpan: ' + o.path, y.err ? 'warn' : 'ok', 7000); R.lastRecording = o.path; KM.changed('rec'); };
        R.recNative = o.id; R.recT0 = Date.now() - (o.ageMs || 0); S.recording = true; R.recDone = new Promise((r) => { R.recDoneRes = r; });
        KM.toast('● Rekaman tetap berjalan (tampilan dipulihkan) — ' + (o.path || ''), 'rec', 6000); KM.changed('rec');
      } else if (o.kind === 'pipe') { // SRT / NDI native yang tetap jalan selama tampilan dipulihkan
        const x = KM.nengine.adoptOut(o); x.kind = 'pipe';
        openHubOut('attach-pipe', { out: o.id }, (m) => {
          if (m.t === 'started' && m.kind === 'srt') { R.srtNat = o.id; S.srt = true; R.srtT0 = m.t0 || Date.now(); R.srtStatus = 'live'; R.srtEncoder = 'mesin native'; KM.changed('srt'); }
          else if (m.t === 'started' && m.kind === 'ndi') { R.ndiNat = o.id; S.ndiOut = true; KM.changed('ndi'); }
          else if (m.t === 'status' && S.srt) { R.srtStatus = m.status; R.srtMsg = m.msg; KM.changed('srt'); }
          else if (m.t === 'stats' && S.srt) { R.srtStats = m; KM.emit('srt-stats', m); }
          else if (m.t === 'closed-native' || m.t === 'closed') { if (R.srtNat === o.id && S.srt) { R.stopSrt(true); outResume('SRT', () => R.startSrt(), () => S.srt, m.why || 'output berhenti'); } if (R.ndiNat === o.id && S.ndiOut) { S.ndiOut = false; R.ndiNat = null; KM.changed('ndi'); outResume('NDI', () => R.startNdi(), () => S.ndiOut, m.why || 'output berhenti'); } }
          else if (m.t === 'error') KM.nengine.outStop(o.id); // tidak ada sesi hub (mis. hub dimulai ulang) → hentikan output yatim
        }).then((r) => { if (R.srtNat === o.id) R.srtWs = r.ws; if (R.ndiNat === o.id) R.ndiWs = r.ws; });
      } else if (o.kind === 'iso') { // MultiCorder native yang tetap merekam selama tampilan dipulihkan
        const x = KM.nengine.adoptOut(o); x.path = o.path; x.onEnd = mcEnd;
        R.mcNat = (R.mcNat || []).concat(x); R.mcNative = true; S.multicorder = true; R.mcT0 = R.mcT0 || Date.now() - (o.ageMs || 0); KM.changed('mc');
      } else if (o.kind === 'ts' && !S.streaming) {
        const sc = KM.settings.stream;
        const r = await openHubOut('attach', {}, nativeMsg(sc));
        if (!r.ok) { try { r.ws && r.ws.close(); } catch (e) {} window.klm.send('nengine:cmd', 'ostop ' + o.id); continue; } // tidak ada ffmpeg lagi → output yatim dihentikan
        const id = r.out && r.out !== o.id && list.some((y) => y.id === r.out) ? r.out : o.id;
        const x = KM.nengine.adoptOut(list.find((y) => y.id === id) || o, { bus: 'M' }); x.onEnd = nativeEnd;
        try { r.ws.send(JSON.stringify({ kind: 'bind', out: id })); } catch (e) {}
        S.streaming = true; R.streamWs = r.ws; R.streamNative = id; R.streamer = null; R.streamT0 = r.t0 || (Date.now() - (o.ageMs || 0)); R.streamEncoder = 'native';
        brReset(o.vk || r.vk || sc.videoBitrate);
        const run = runGet(); if (KM.live && KM.live.restoreSession && run && run.live) KM.live.restoreSession(run.live);
        (r.dests || []).forEach((d) => KM.emit('stream-dest', d)); R.nativeDests = (r.dests || []).map((d) => ({ enabled: true, id: d.id, url: d.url }));
        KM.toast('● LIVE tetap berjalan — tampilan KLM dipulihkan tanpa memutus siaran', 'rec', 6000);
        KM.changed('stream');
      }
    }
  };
  let plainGen = 0;
  const plainMsg = (gen) => (m) => {
    if (m.t === 'dest') { if (gen === plainGen) KM.emit('stream-dest', m); }
    else if (m.t === 'net') { if (gen === plainGen) brNet(m); }
    else if (m.t === 'stats') { if (gen === plainGen) { R.stats = m; KM.emit('stream-stats', m); } }
    else if (m.t === 'log') { R.log = ((R.log || '') + m.msg).slice(-6000); KM.emit('stream-log', m.msg); }
    else if ((m.t === 'ended' || m.t === 'closed') && S.streaming && gen === plainGen && !R.swapping) autoResume('pengirim siaran berhenti');
  };

  // ---------- BITRATE LANGSUNG & BITRATE DINAMIS ----------
  // Mesin native: bitrate encoder H.264 diubah di tempat (perintah obr) — siaran tidak berhenti, tidak menyambung ulang.
  // Bitrate dinamis membaca antrean data yang belum terkirim (hub → ffmpeg tertahan saat upload internet lebih lambat dari
  // bitrate): antrean naik → bitrate segera turun; jaringan lega cukup lama → bitrate naik bertahap sampai batas maksimum.
  // Kenaikan yang langsung membuat antrean naik lagi membuat percobaan berikutnya menunggu lebih lama (tidak naik-turun terus).
  const BR = R.br = { cur: 0, out: 0, q: 0, qs: 0, state: '', auto: false, busy: false, unsupported: false, hist: [] };
  R.brLimits = function () {
    const sc = KM.settings.stream, base = Math.max(300, +sc.videoBitrate || 4500);
    const max = Math.max(base, +sc.abrMax || base);
    const min = Math.min(base, Math.max(300, +sc.abrMin || Math.max(800, Math.round(base * 0.3 / 100) * 100)));
    return { base, max, min };
  };
  function brReset(kbps) {
    Object.assign(BR, { cur: Math.round(kbps), out: 0, q: 0, qs: 0, qB: 0, capEst: 0, capAt: 0, state: 'lancar', at: Date.now(), okSince: Date.now(), upAt: 0, upWait: 10000, lastDown: 0, drop: 0, busy: false, unsupported: false, hist: [[Date.now(), Math.round(kbps), 'mulai']], stableAt: Date.now() });
    BR.auto = !!KM.settings.stream.abr && !!R.streamNative;
  }
  async function brApply(kbps, why) {
    kbps = Math.max(300, Math.round(kbps / 100) * 100);
    if (!S.streaming || BR.busy || kbps === BR.cur) return false;
    BR.busy = true;
    try {
      let ok = false;
      if (R.streamNative) ok = await KM.nengine.outBitrate(R.streamNative, kbps);
      else if (R.plain) ok = await restartPlain(kbps);
      if (!ok) {
        if (R.streamNative && !BR.unsupported) { BR.unsupported = true; KM.toast('Encoder video menolak perubahan bitrate saat live — bitrate baru berlaku saat live berikutnya', 'warn', 8000); }
        return false;
      }
      BR.cur = kbps; BR.at = Date.now(); BR.hist.push([Date.now(), kbps, why]); if (BR.hist.length > 60) BR.hist.shift();
      KM.changed('stream');
      return true;
    } finally { BR.busy = false; }
  }
  /** atur bitrate video (kbps): tersimpan sebagai bitrate streaming dan langsung berlaku bila sedang live */
  R.setBitrate = async function (kbps) {
    const sc = KM.settings.stream; kbps = Math.max(300, Math.min(50000, Math.round(kbps / 100) * 100));
    sc.videoBitrate = kbps; if (sc.abrMax && sc.abrMax < kbps) sc.abrMax = kbps; KM.saveSettings && KM.saveSettings();
    if (!S.streaming) { KM.changed('stream'); return true; }
    for (let i = 0; i < 50 && BR.busy; i++) await new Promise((r) => setTimeout(r, 100)); // perubahan sebelumnya masih diproses
    const ok = await brApply(kbps, 'manual');
    if (ok) { BR.okSince = Date.now(); BR.upWait = 10000; KM.toast('Bitrate live: ' + (kbps / 1000).toFixed(1) + ' Mbps' + (R.streamNative ? ' (tanpa berhenti)' : ''), 'ok', 2500); }
    return ok;
  };
  R.setAbr = function (on) {
    const sc = KM.settings.stream; sc.abr = !!on; KM.saveSettings && KM.saveSettings();
    BR.auto = !!on && !!R.streamNative && S.streaming;
    if (!on && S.streaming && R.streamNative && BR.cur !== R.brLimits().base) brApply(R.brLimits().base, 'manual'); // kembali ke bitrate pilihan
    KM.changed('stream');
  };
  function brNet(m) {
    const now = Date.now(), aud = KM.settings.stream.audioBitrate || 160;
    const q = m.q || 0, bps = (BR.cur + aud) * 125, qs = q / bps, dropped = (m.drop || 0) > BR.drop;
    const qPrev = BR.qB || 0; BR.qB = q;
    BR.q = q; BR.qs = qs; BR.drop = m.drop || 0; if (m.kbps > 0) BR.out = m.kbps;
    BR.state = dropped || qs > 2 ? 'padat' : qs > 0.6 ? 'tersendat' : 'lancar';
    const congested = dropped || qs > 1;
    // saat antrean ada, laju yang diterima ffmpeg ≈ kecepatan upload sebenarnya → perkiraan kapasitas internet
    if (qs > 0.4 && m.kbps > 0) { BR.capEst = BR.capEst && now - BR.capAt < 60000 ? Math.round(BR.capEst * 0.6 + m.kbps * 0.4) : m.kbps; BR.capAt = now; }
    if (BR.capEst && now - BR.capAt > 300000) BR.capEst = 0; // perkiraan lama (5 menit) tidak dipakai lagi
    if (qs < 0.25 && !dropped) { if (!BR.okSince) BR.okSince = now; } else BR.okSince = 0;
    if (!BR.auto || BR.unsupported || BR.busy || !R.streamNative) return;
    const L = R.brLimits();
    if (BR.cur > L.max) { brApply(L.max, 'batas'); return; }
    if (congested && BR.cur > L.min) {
      if (now - BR.lastDown < 2500) return;
      // sesudah turun, antrean sedang terkuras dan akan habis < 15 detik → tunggu, jangan turun lagi
      const drain = qPrev - q;
      if (!dropped && BR.lastDown && now - BR.lastDown < 20000 && drain > 0 && q / drain < 15) return;
      let nx = BR.capEst ? Math.min(BR.cur * 0.9, BR.capEst * 0.85 - aud) : BR.cur * 0.75;
      if (dropped || qs > 5) nx = Math.min(nx, BR.cur * 0.6);
      if (BR.upAt && now - BR.upAt < 30000 && now - BR.lastDown > 30000) BR.upWait = Math.min(120000, BR.upWait * 2); // kenaikan tadi kebablasan → coba naik lagi lebih lama
      BR.lastDown = now; BR.stableAt = now;
      brApply(Math.max(L.min, nx), 'turun');
      return;
    }
    if (now - BR.stableAt > 180000 && BR.upWait > 10000) { BR.upWait = Math.max(10000, BR.upWait / 2); BR.stableAt = now; } // stabil lama → berani mencoba lagi
    if (!BR.okSince || BR.cur >= L.max) return;
    // di bawah kapasitas yang sudah diketahui → naik cepat; di atasnya → menjajal pelan (internet mungkin sudah lebih lega)
    const room = BR.capEst ? BR.capEst * 0.85 - aud : 0, fast = room > BR.cur * 1.05;
    const wait = fast ? 5000 : BR.upWait;
    if (now - BR.okSince < wait || now - BR.at < wait) return;
    const nx = fast ? Math.min(room, BR.cur * 1.25) : Math.max(BR.cur + 300, BR.cur * 1.15);
    BR.upAt = now; BR.okSince = now;
    brApply(Math.min(L.max, nx), 'naik');
  }
  R._brNet = brNet; R._brReset = brReset; // uji
  // jalur biasa (tanpa mesin native): encoder Chromium/ffmpeg tidak bisa diubah di tempat → sambung ulang singkat (±2 detik)
  async function restartPlain(kbps) {
    if (!S.streaming || R.streamNative || !R.plain || R.swapping) return false;
    R.swapping = true;
    try {
      const P = R.plain, cfg = Object.assign({}, P.cfg, { videoBitrate: kbps });
      const vbps = P.copy ? kbps * 1000 : Math.round(Math.max(kbps * 2500, 8000000) * R.fpsScale());
      try { R.streamer && R.streamer.stop(); } catch (e) {}
      try { R.streamWs && R.streamWs.close(); } catch (e) {}
      R.streamer = null;
      await new Promise((r) => setTimeout(r, 900)); // ffmpeg lama menutup koneksi RTMP dulu
      if (!S.streaming) return false;
      const gen = ++plainGen;
      const r = await openHubOut('stream', { cfg }, plainMsg(gen));
      if (!r.ok) { KM.toast('Sambung ulang gagal: ' + r.msg, 'err', 6000); R.swapping = false; R.stopStreaming(true); return false; }
      R.streamWs = r.ws; R.plain.cfg = cfg;
      R.streamer = pipeRecorder(r.ws, mixStream('M'), P.mime, vbps, 100);
      return true;
    } finally { R.swapping = false; }
  }

  function joinKey(url, key) {
    if (!key) return url;
    if (/^srt:/i.test(url)) return url + (url.includes('?') ? '&' : '?') + 'streamid=' + String(key).replace(/[&\s]/g, ''); // apa adanya: libsrt tidak mendekode %XX
    return url.replace(/\/+$/, '') + '/' + key;
  }
  // ---------- akun live ditambah / diubah / dilepas SAAT live (panel Live) ----------
  // hub menjalankan satu ffmpeg per tujuan: hanya tujuan itu yang disambung / diputus, tujuan lain tidak terganggu
  function destsNow() { const P = R.plain; return P && P.cfg ? P.cfg.destinations : (R.nativeDests || (R.nativeDests = [])); }
  function destsSave(list) {
    if (R.plain && R.plain.cfg) R.plain.cfg.destinations = list; else R.nativeDests = list;
    const run = runGet(); if (run) { run.dests = list; run.live = KM.live && KM.live.session ? KM.live.session : run.live; runSet(run); }
  }
  R.destAdd = function (id, url) {
    if (!S.streaming || !R.streamWs || R.streamWs.readyState !== 1) return false;
    try { R.streamWs.send(JSON.stringify({ kind: 'dest-add', id, url })); } catch (e) { return false; }
    destsSave(destsNow().filter((d) => d.id !== id).concat([{ enabled: true, id, url }]));
    return true;
  };
  R.destDel = function (id) {
    if (!S.streaming || !R.streamWs) return false;
    try { R.streamWs.send(JSON.stringify({ kind: 'dest-del', id })); } catch (e) {}
    destsSave(destsNow().filter((d) => d.id !== id));
    return true;
  };
  R.stopStreaming = async function (silent) {
    if (silent !== true && AR.busy) { AR.stopReq = true; runSet(null); if (KM.live) R.liveEnd = KM.live.finish(); KM.toast('Streaming dihentikan'); KM.changed('stream'); return true; } // operator menekan stop saat sedang menyambung ulang
    if (!S.streaming) return true;
    S.streaming = false; runSet(null);
    if (R.streamNative) { const id = R.streamNative; R.streamNative = null; KM.nengine.outStop(id); }
    try { R.streamer && R.streamer.stop(); } catch (e) {}
    const sw = R.streamWs; // "stop" = memang dihentikan (koneksi yang putus tanpa ini = tampilan dimuat ulang → siaran native tetap jalan)
    setTimeout(() => { try { if (sw && sw.readyState === 1) sw.send(JSON.stringify({ kind: 'stop', why: silent === true ? 'dihentikan otomatis oleh KLM' : 'dihentikan dari KLM' })); sw && sw.close(); } catch (e) {} if (R.streamWs === sw) R.streamWs = null; }, 400);
    R.streamer = null; R.stats = null; R.plain = null; R.nativeDests = null; BR.auto = false; BR.out = 0; BR.q = 0; BR.qs = 0;
    if (KM.live) R.liveEnd = KM.live.finish(); // akhiri siaran YouTube/Facebook yang dibuat lewat API
    if (silent !== true) KM.toast('Streaming dihentikan');
    KM.changed('stream');
    return true;
  };
  R.toggleStreaming = () => (S.streaming || AR.busy ? R.stopStreaming() : R.startStreaming());
  // dipakai output vertikal 9:16 (vertical.js)
  Object.assign(R, { openHubOut, pipeRecorder, makeWriter, joinKey });

  // ---------- SRT CALLER → GATEWAY / DECODER TV (realtime) ----------
  R.srtStatus = 'off'; R.srtMsg = ''; R.srtStats = null; R.srtLog = '';
  R.srtCfg = () => KM.settings.srt || (KM.settings.srt = {});
  R.startSrt = async function () {
    if (S.srt) return true;
    const c = R.srtCfg();
    if (c.mode !== 'listener' && !String(c.host || '').trim()) {
      if (KM.isElectron && !c.streamid && KM.tvout && KM.tvout.owner()) return R.tvConnect(); // belum diatur → (pemilik) langsung sambungkan ke Layar TV Masjid
      KM.toast('Isi IP / host gateway SRT dulu', 'warn'); KM.dialogs.settings('srt'); return false;
    }
    // gateway Layar TV di PC ini: pastikan pengawasnya berjalan (gateway menyala sendiri selama KLM terbuka)
    if (KM.isElectron && R.tvSrtOn() && KM.tvout && KM.tvout.owner()) window.klm.invoke('tvgw:ensure').catch(() => {});
    if (c.passphrase && (c.passphrase.length < 10 || c.passphrase.length > 79)) { KM.toast('Passphrase SRT harus 10–79 karakter', 'warn'); KM.dialogs.settings('srt'); return false; }
    const h264 = H264_WEBM.find((m) => MediaRecorder.isTypeSupported(m));
    let encoder = c.encoder || 'auto';
    if (encoder === 'auto') { const e = await R.detectEncoders(); encoder = e.nvenc ? 'nvenc' : e.qsv ? 'qsv' : e.amf ? 'amf' : 'x264'; }
    if (encoder === 'copy' && !h264) encoder = 'x264';
    const RES = { same: null, '1080': [1920, 1080], '720': [1280, 720], '576': [1024, 576] };
    let wh = RES[c.res] || null;
    if (wh && KM.settings.height > KM.settings.width) wh = [wh[1], wh[0]];
    // x264 (tanpa GPU): preset menyesuaikan jumlah core agar tetap realtime
    const cores = navigator.hardwareConcurrency || 4;
    const preset = c.preset && c.preset !== 'auto' && c.encoder === 'x264' ? c.preset : (cores >= 12 ? 'veryfast' : cores >= 6 ? 'superfast' : 'ultrafast');
    const cfg = Object.assign({}, c, { encoder, preset, fps: KM.settings.fps, width: wh ? wh[0] : 0, height: wh ? wh[1] : 0 });
    R.srtSlow = 0; R.srtWarned = false;
    R.srtStatus = 'menyambung'; R.srtMsg = ''; R.srtStats = null; R.srtLog = '';
    // KLM Native N1: mesin native siap → SRT memakai encode H.264 GPU mesin (aliran sendiri lewat pipa), tidak ikut berhenti saat tampilan macet
    const nat = await natOut(cfg.width || 0, cfg.height || 0, +c.videoBitrate || 6000, +c.audioBitrate || 192);
    const r = await openHubOut('srt', nat ? { cfg, native: true, out: nat.id } : { cfg }, (m) => {
      if (m.t === 'status') { R.srtStatus = m.status; R.srtMsg = m.msg; if (m.status === 'live') KM.toast('● SRT tersambung ke gateway — Program tayang realtime', 'ok', 4000); KM.changed('srt'); }
      else if (m.t === 'stats') {
        R.srtStats = m; KM.emit('srt-stats', m);
        const sp = parseFloat(m.speed); R.srtSlow = sp && sp < 0.93 ? R.srtSlow + 1 : 0;
        if (R.srtSlow >= 8 && !R.srtWarned) { R.srtWarned = true; KM.toast('SRT: encoder tidak kuat realtime (' + m.speed + '). Turunkan resolusi ke 720p / bitrate, atau pakai encoder GPU di Pengaturan → SRT / TV.', 'warn', 9000); }
      }
      else if (m.t === 'log') { R.srtLog = (R.srtLog + m.msg).slice(-6000); }
      else if ((m.t === 'closed' || m.t === 'closed-native') && S.srt) { R.stopSrt(true); outResume('SRT', () => R.startSrt(), () => S.srt, m.why || 'hub media tertutup'); }
    });
    if (!r.ok) { R.srtStatus = 'off'; if (nat) KM.nengine.outStop(nat.id); KM.toast('SRT gagal: ' + r.msg, 'err', 6000); KM.changed('srt'); return false; }
    if (nat) { R.srtWs = r.ws; R.srtNat = nat.id; R.srtRec = null; S.srt = true; R.srtT0 = Date.now(); R.srtEncoder = 'mesin native (' + (nat.enc || 'GPU') + ')'; KM.toast('SRT (mesin native) ' + (c.mode === 'listener' ? 'menunggu gateway di port ' + c.port : 'menyambung ke ' + c.host + ':' + c.port) + '…', 'rec', 3500); KM.changed('srt'); return true; }
    const copy = encoder === 'copy';
    const vbps = copy ? c.videoBitrate * 1000 : Math.round(Math.max(c.videoBitrate * 2500, 10000000) * R.fpsScale());
    R.srtWs = r.ws;
    R.srtRec = pipeRecorder(r.ws, mixStream('M'), h264 || 'video/webm;codecs=vp8,opus', vbps, 50);
    S.srt = true; R.srtT0 = Date.now(); R.srtEncoder = encoder;
    KM.toast('SRT ' + (c.mode === 'listener' ? 'menunggu gateway di port ' + c.port : 'menyambung ke ' + c.host + ':' + c.port) + '…', 'rec', 3500);
    KM.changed('srt');
    return true;
  };
  R.stopSrt = function (silent) {
    if (silent !== true) R.outResumeStop('SRT');
    if (!S.srt) return true;
    S.srt = false; R.srtStatus = 'off'; R.srtStats = null;
    if (R.srtNat) { try { R.srtWs.send(JSON.stringify({ kind: 'stop' })); } catch (e) {} R.srtNat = null; }
    try { R.srtRec && R.srtRec.stop(); } catch (e) {}
    setTimeout(() => { try { R.srtWs && R.srtWs.close(); } catch (e) {} R.srtWs = null; }, 300);
    if (silent !== true) KM.toast('Output SRT dihentikan');
    KM.changed('srt');
    return true;
  };
  R.toggleSrt = () => (S.srt ? R.stopSrt() : R.startSrt());

  // ---------- LAYAR TV MASJID: sama persis dengan vMix ----------
  // Gateway Layar TV (MediaMTX) dipasang di PC ini dengan pemasang yang sama dengan vMix (PASANG-GATEWAY-VMIX.bat).
  // KLM lalu mengirim Program seperti vMix: SRT caller 127.0.0.1:8890, Stream ID publish:vmix, encoder H.264 GPU mesin
  // native, GOP 1 dtk. Gateway meneruskannya TANPA encode ulang ke semua TV (Wi-Fi sama lewat WebRTC, jaringan lain
  // lewat internet). Dulu gateway menarik Program dari KLM lewat WebRTC (encode ulang di KLM, berat & patah-patah).
  const TV_SRT = { mode: 'caller', host: '127.0.0.1', port: 8890, streamid: 'publish:vmix', latency: 20, passphrase: '', encoder: 'auto', res: 'same', videoBitrate: 8000, cbr: true, autoStart: false }; // tidak menyala sendiri saat KLM dibuka (permintaan pengguna)
  R.tvSrtOn = () => { const c = R.srtCfg(); return c.streamid === TV_SRT.streamid && +c.port === TV_SRT.port && /^(127\.0\.0\.1|localhost)$/.test(String(c.host || '').trim()); };
  let tvBusy = false;
  R.tvStep = '';
  R.tvConnect = async function () {
    if (!KM.isElectron) { KM.toast('Sambungan Layar TV hanya di KLM versi PC (Windows)', 'warn'); return false; }
    if (!(KM.tvout && KM.tvout.owner())) { KM.toast('Layar TV Masjid adalah fitur khusus — perlu lisensi dengan fitur Layar TV Masjid', 'warn'); return false; }
    if (tvBusy) return false;
    tvBusy = true;
    const step = (t) => { R.tvStep = t; KM.changed('srt'); if (t) KM.toast('📺 ' + t, 'info', 6000); };
    try {
      step('Memeriksa gateway Layar TV di PC ini…');
      const f = await window.klm.invoke('tvgw:find', { lan: false });
      if (f.platform !== 'win32') throw new Error('Gateway Layar TV hanya bisa dipasang di Windows');
      if (!f.installed && !f.local.ok) {
        if (!(await UI().confirm('Pasang gateway Layar TV di PC ini (sama seperti untuk vMix)? Sekali saja, ± 1 menit — setujui izin administrator bila muncul.', 'Pasang'))) { R.tvStep = ''; return false; }
        const r = await window.klm.invoke('tvgw:install'); if (!r.ok) throw new Error(r.msg);
      } else if (!f.local.ok) {
        step('Menyalakan gateway Layar TV…');
        const r = await window.klm.invoke('tvgw:start'); if (!r.ok) throw new Error(r.msg);
      } else if (f.local.klm === 'tayang' && !(S.srt && R.tvSrtOn())) {
        if (!(await UI().confirm('Gateway sedang menerima siaran lain (mis. vMix masih mengirim SRT). Hentikan dulu output SRT di vMix, lalu lanjutkan. Lanjutkan sekarang?', 'Lanjutkan'))) { R.tvStep = ''; return false; }
      }
      // Program KLM dikirim seperti vMix. TV tidak lagi menarik langsung dari KLM (encode WebRTC terpisah per TV)
      if (KM.tvout && KM.tvout.on()) KM.tvout.set(false);
      const c = R.srtCfg(), same = R.tvSrtOn();
      Object.assign(c, TV_SRT, { videoBitrate: same && +c.videoBitrate >= 4000 ? +c.videoBitrate : TV_SRT.videoBitrate });
      KM.saveSettings();
      if (S.srt && !same) R.stopSrt(true);
      if (!S.srt) { step('Mengirim Program KLM ke gateway (SRT)…'); if (!(await R.startSrt())) throw new Error('Output SRT ke gateway gagal dimulai'); }
      step('Menunggu gateway menerima Program KLM…');
      const r = await window.klm.invoke('tvgw:wait', 25);
      R.tvStep = '';
      if (r.ok && r.klm === 'tayang') { KM.toast('📺 Program KLM tampil di Layar TV Masjid (seperti vMix). Saat KLM dibuka lagi, tekan tombol ini untuk menyambung.', 'ok', 9000); return true; }
      KM.toast('📺 Gateway belum menerima Program KLM — lihat status SRT di Pengaturan → SRT / TV, lalu tekan tombol ini lagi.', 'warn', 9000); return false;
    } catch (e) {
      R.tvStep = ''; KM.toast('📺 ' + (e.message || e), 'err', 9000); return false;
    } finally { tvBusy = false; KM.changed('srt'); }
  };
  if (KM.isElectron && window.klm.on) window.klm.on('tvgw:step', (t) => { R.tvStep = t; KM.toast('📺 ' + t, 'info', 6000); KM.changed('srt'); });
  const UI = () => KM.ui;
  R.srtTime = () => (S.srt ? (Date.now() - R.srtT0) / 1000 : 0);

  // ---------- OUTPUT NDI (juga = Virtual Camera lewat "NDI Webcam") ----------
  // KLM Native N4: NDI langsung dari mesin (video GPU tanpa encode/decode ulang + audio Master) & Fill & Key (alfa)
  const ndiEngWant = () => KM.nengine && KM.nengine.ndiUsable && KM.nengine.ndiUsable() && KM.settings.nativeNdi !== false;
  async function ndiEngStart(nm, w, hgt) {
    const N = KM.nengine, st = KM.settings;
    const r = await N.ndiStart('n1', nm, w, hgt, 'pgm', Math.min(60, st.fps));
    if (!r.ok) return r;
    R.ndiEng = { name: nm, key: false };
    if (st.ndiKey) { // Fill & Key: sumber kedua "<nama> (Key)" — grafis/overlay saja dengan kanal alfa (BGRA)
      const k = await N.ndiStart('n2', nm + ' (Key)', st.width, st.height, 'key', Math.min(60, st.fps));
      if (k.ok) R.ndiEng.key = true; else KM.toast('NDI Fill & Key: ' + k.err, 'warn', 6000);
    }
    return r;
  }
  R.ndiEngLost = () => { // mesin native mulai ulang → pengirim NDI-nya hilang; nyalakan lagi (mesin / jalur lama)
    if (!R.ndiEng) return; R.ndiEng = null;
    if (!S.ndiOut) return; S.ndiOut = false; KM.changed('ndi');
    setTimeout(() => { if (!S.ndiOut) R.startNdi(); }, 4000);
  };
  R.setNdiKey = async (on) => { // Fill & Key bisa dinyalakan/dimatikan saat NDI sedang jalan
    KM.settings.ndiKey = !!on; KM.saveSettings();
    if (!R.ndiEng) return;
    if (!on) { KM.nengine.ndiStop('n2'); R.ndiEng.key = false; }
    else if (!R.ndiEng.key) { const k = await KM.nengine.ndiStart('n2', R.ndiEng.name + ' (Key)', KM.settings.width, KM.settings.height, 'key', Math.min(60, KM.settings.fps)); if (k.ok) R.ndiEng.key = true; else KM.toast('NDI Fill & Key: ' + k.err, 'warn', 6000); }
    KM.changed('ndi');
  };
  R.startNdi = async function (name) {
    if (S.ndiOut) return true;
    const w = Math.min(KM.settings.width, KM.settings.ndiWidth || 1280), hgt = Math.round(w * KM.settings.height / KM.settings.width);
    const opts = { name: name || KM.settings.ndiName || 'KLM', width: w, height: hgt, fps: Math.min(30, KM.settings.fps) };
    if (ndiEngWant()) {
      const e = await ndiEngStart(opts.name, w, hgt);
      if (e.ok) { S.ndiOut = true; KM.changed('ndi'); KM.toast('NDI aktif (mesin native, dengan audio' + (R.ndiEng.key ? ' + Fill & Key' : '') + '): "' + opts.name + '"', 'ok', 5000); return true; }
      console.warn('[ndi] mesin native:', e.err); // NDI Runtime tidak ada / galat → jalur lama (pesan galat yang sama muncul di bawah bila gagal juga)
    } else if (KM.settings.ndiKey) KM.toast('NDI Fill & Key butuh mesin native aktif (Pengaturan → Performa)', 'warn', 6000);
    const nat = await natOut(w, hgt, 20000, 128); // KLM Native N1: aliran mesin berkualitas tinggi (didekode lagi untuk NDI)
    const r = await openHubOut('ndi', nat ? { opts, native: true, out: nat.id } : { opts }, (m) => {
      if ((m.t === 'closed' || m.t === 'closed-native') && S.ndiOut) { S.ndiOut = false; KM.changed('ndi'); }
    });
    if (!r.ok) { if (nat) KM.nengine.outStop(nat.id); KM.toast('NDI gagal: ' + r.msg, 'err', 7000); return false; }
    if (nat) { R.ndiWs = r.ws; R.ndiNat = nat.id; R.ndiRec = null; S.ndiOut = true; KM.changed('ndi'); KM.toast('NDI aktif (mesin native): "' + opts.name + '" — pakai NDI Webcam untuk virtual camera', 'ok', 5000); return true; }
    const h264 = H264_WEBM.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm;codecs=vp8,opus';
    R.ndiWs = r.ws;
    R.ndiRec = pipeRecorder(r.ws, KM.engine.programStream(), h264.replace(',opus', ''), 15e6, 50);
    S.ndiOut = true; KM.changed('ndi');
    KM.toast('NDI aktif: "' + (name || KM.settings.ndiName || 'KLM') + '" — pakai NDI Webcam untuk virtual camera', 'ok', 5000);
    return true;
  };
  R.stopNdi = function () {
    R.outResumeStop('NDI');
    if (!S.ndiOut) return true;
    S.ndiOut = false;
    if (R.ndiEng) { KM.nengine.ndiStop('n1'); KM.nengine.ndiStop('n2'); R.ndiEng = null; KM.changed('ndi'); return true; }
    if (R.ndiNat) { try { R.ndiWs.send(JSON.stringify({ kind: 'stop' })); } catch (e) {} R.ndiNat = null; }
    try { R.ndiRec && R.ndiRec.stop(); } catch (e) {}
    setTimeout(() => { try { R.ndiWs.close(); } catch (e) {} }, 200);
    KM.changed('ndi'); return true;
  };
  R.toggleNdi = () => (S.ndiOut ? R.stopNdi() : R.startNdi());

  // ---------- MULTICORDER (rekam tiap input terpisah) ----------
  R.startMultiCorder = async function (ids) {
    if (S.multicorder) return;
    const list = (ids || KM.settings.multicorder || []).map((id) => KM.getInput(id)).filter(Boolean);
    // KLM Native M4: tiap input direkam mesin native (H.264 GPU, suara mentah input itu dari mixer mesin) → tetap merekam walau
    // tampilan KLM macet / crash. Tanpa pilihan: semua kamera, capture card, KLMCAM & KLM Call.
    const N = KM.nengine, nat = !!(KM.isElectron && N && N.isoSrc && N.outStart);
    if (nat) {
      const cand = list.length ? list : S.inputs.filter((i) => ['camera', 'klmcam', 'call'].includes(i.type));
      const ok = cand.filter((i) => N.isoSrc(i));
      if (ok.length && ok.length === cand.length) {
        const folder = await KM.defaultFolder('rec'), st = KM.stamp(); R.mcNat = [];
        for (const inp of ok) {
          const name = 'MC-' + st + '-' + KM.inputNum(inp) + '-' + inp.title.replace(/[^\w-]+/g, '_') + '.mp4', path = KM.joinPath(folder, name);
          try { const x = await N.outStart('iso', { path, src: N.isoSrc(inp), inputId: inp.id, vk: KM.settings.recVideoKbps * R.fpsScale(), ak: KM.settings.recAudioKbps }); x.path = path; x.onEnd = mcEnd; R.mcNat.push(x); }
          catch (e) { KM.toast('MultiCorder native "' + inp.title + '": ' + e.message, 'warn', 6000); }
        }
        if (R.mcNat.length) { R.mcNative = true; R.mc = []; S.multicorder = true; R.mcT0 = Date.now(); KM.toast('MultiCorder merekam ' + R.mcNat.length + ' input (mesin native, tetap merekam walau tampilan macet)', 'rec'); KM.changed('mc'); return; }
      }
    }
    const targets = list.length ? list : S.inputs.filter((i) => i.rt.stream && i.rt.stream.getVideoTracks().length);
    if (!targets.length) { KM.toast('Tidak ada input kamera/capture untuk MultiCorder', 'warn'); return; }
    const mime = pickMime(KM.settings.recFormat);
    R.mc = [];
    for (const inp of targets) {
      let stream = inp.rt.stream;
      if (!stream) continue;
      const name = 'MC-' + KM.stamp() + '-' + (KM.inputNum(inp)) + '-' + inp.title.replace(/[^\w-]+/g, '_') + '.' + ext(mime);
      const w = await makeWriter(name, 'rec');
      const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: KM.settings.recVideoKbps * 1000 });
      mr.ondataavailable = (e) => { if (e.data.size) w.write(e.data); };
      mr.onstop = () => w.close();
      mr.start(1000);
      R.mc.push(mr);
    }
    S.multicorder = true; R.mcT0 = Date.now();
    KM.toast('MultiCorder merekam ' + R.mc.length + ' input', 'rec');
    KM.changed('mc');
  };
  function mcEnd(y) { R.mcNat = (R.mcNat || []).filter((x) => x.id !== y.id); if (y.err) KM.toast('MultiCorder: ' + y.err, 'warn', 6000); if (!R.mcNat.length && R.mcNative && S.multicorder) { R.mcNative = false; S.multicorder = false; KM.changed('mc'); } }
  R.stopMultiCorder = function () {
    if (R.mcNat && R.mcNat.length) { const l = R.mcNat; R.mcNat = []; R.mcNative = false; l.forEach((x) => { KM.nengine.outStop(x.id); }); KM.toast('MultiCorder berhenti — ' + l.length + ' file tersimpan di folder rekaman'); }
    R.mcNative = false; R.mc = R.mc || [];
    R.mc.forEach((m) => { try { m.stop(); } catch (e) {} });
    R.mc = []; S.multicorder = false; KM.changed('mc');
    KM.toast('MultiCorder berhenti');
  };
  R.toggleMultiCorder = () => (S.multicorder ? R.stopMultiCorder() : R.startMultiCorder());

  // ---------- SNAPSHOT ----------
  R.snapshot = async function (inpKey) {
    let blob;
    if (inpKey) {
      const inp = KM.getInput(inpKey); if (!inp) return false;
      const c = document.createElement('canvas'); c.width = KM.settings.width; c.height = KM.settings.height;
      const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
      KM.engine.drawInputRect(x, inp, 0, 0, c.width, c.height, 0);
      blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    } else blob = await KM.engine.snapshot();
    const name = 'Snapshot-' + KM.stamp() + '.png';
    if (KM.isElectron) {
      const folder = await KM.defaultFolder('snap');
      const p = KM.joinPath(folder, name);
      await window.klm.invoke('file:write-binary', p, await blob.arrayBuffer());
      KM.toast('Snapshot: ' + p, 'ok', 4000);
    } else KM.downloadBlob(blob, name);
    return true;
  };

  R.recTime = () => (S.recording ? (Date.now() - R.recT0) / 1000 : 0);
  R.streamTime = () => (S.streaming ? (Date.now() - R.streamT0) / 1000 : 0);
})(window.KM);
