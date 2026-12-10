/* KLM - mixer audio: per-input gain, EQ 3-band, kompresor, noise gate, delay, pan, fader, mute, solo,
   bus Master / A / B, audio-follow-video (Auto), VU meter stereo, monitor headphone.
   Tahap 1 mixer native penuh: selama mesin native aktif, panel ini hanya PENGATUR & PENAMPIL. Suara sumber mesin (file video,
   aliran, capture card, mic) dicampur di mesin; meter, monitor headphone, output bus A/B ke perangkat, loudness (LUFS),
   limiter Master, reverb, solo dan mix-minus tamu Call juga dari mesin. Grafik audio di bawah tetap dipakai untuk sumber yang
   hanya ada di KLM (KLMCAM/Call yang dipegang tampilan, Web Browser, input ber-efek/VST) dan sebagai cadangan bila mesin mati. */
'use strict';
(function (KM) {
  const A = KM.audio = { strips: new Map(), ready: false };
  let ctx;

  function dbToGain(db) { return Math.pow(10, db / 20); }
  A.volToGain = (v) => (v <= 0 ? 0 : Math.pow(v / 100, 2));

  function meterNodes(src) {
    const sp = ctx.createChannelSplitter(2);
    const L = ctx.createAnalyser(), R = ctx.createAnalyser();
    L.fftSize = R.fftSize = 1024;
    src.connect(sp); sp.connect(L, 0); sp.connect(R, 1);
    return { L, R, bufL: new Float32Array(1024), bufR: new Float32Array(1024), peakL: 0, peakR: 0, holdL: 0, holdR: 0 };
  }
  function readMeter(m) {
    // dibaca dari beberapa tempat (kartu input, mixer, ducking) → cukup sekali per ±15 ms
    const t = performance.now(); if (t - (m._at || 0) < 15) return m; m._at = t;
    let pl = 0, pr = 0;
    const N = KM.nengine, nk = m.natKey;
    if (nk && N && N.lvlFresh && N.lvlFresh()) { const v = N.lvl.get(nk); if (v) { pl = v[0]; pr = v[1]; } } // meter dari mixer mesin
    else {
      m.L.getFloatTimeDomainData(m.bufL); m.R.getFloatTimeDomainData(m.bufR);
      for (let i = 0; i < 1024; i++) { const a = Math.abs(m.bufL[i]), b = Math.abs(m.bufR[i]); if (a > pl) pl = a; if (b > pr) pr = b; }
    }
    m.peakL = Math.max(pl, m.peakL * 0.85); m.peakR = Math.max(pr, m.peakR * 0.85);
    m.holdL = Math.max(pl, m.holdL - 0.005); m.holdR = Math.max(pr, m.holdR - 0.005);
    return m;
  }
  A.readMeter = readMeter;
  A.toDb = (v) => (v <= 0.00001 ? -100 : 20 * Math.log10(v));

  A.init = function () {
    if (ctx) return;
    ctx = A.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive', sampleRate: 48000 });
    const bus = (name) => {
      const g = ctx.createGain(); const mute = ctx.createGain();
      if (name === 'M') { // rak efek master → limiter master (cegah suara pecah/clipping)
        const rack = A.masterRack = KM.afx.rack(ctx); g.connect(rack.input);
        const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -1.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.08;
        const wet = ctx.createGain(), dry = ctx.createGain();
        rack.output.connect(lim); lim.connect(wet); wet.connect(mute); rack.output.connect(dry); dry.connect(mute);
        A.limiter = { wet, dry, src: rack.output, comp: lim }; // comp diganti limiter true-peak (loudness.js) bila AudioWorklet siap
      } else g.connect(mute);
      const dest = ctx.createMediaStreamDestination(); dest.channelCount = 2;
      // penundaan audio output (penyelarasan suara & gambar rekam / streaming) — tidak memengaruhi monitor
      const odly = ctx.createDelay(2.5); odly.delayTime.value = KM.clamp((+KM.settings.avOffset || 0) / 1000, 0, 2);
      mute.connect(odly); odly.connect(dest);
      return { name, gain: g, mute, dest, odly, meter: meterNodes(mute), vol: 100, muted: false };
    };
    A.master = bus('M'); A.busA = bus('A'); A.busB = bus('B');
    A.soloBus = ctx.createGain();
    A.mmBus = ctx.createGain(); // jumlah semua input ke Master (untuk mix-minus KLM Call)
    // KLM Native: bus "khusus KLM" — hanya strip yang TIDAK dicampur mesin native (KLMCAM, Call, Web Browser, input ber-efek/VST,
    // reverb). Dikirim ke mixer audio mesin sebagai sumber _klmM/_klmA/_klmB; sumber mesin dicampur langsung di mesin.
    A.kx = {};
    ['M', 'A', 'B', 'S'].forEach((b) => { A.kx[b] = { g: ctx.createGain() }; }); // disadap AudioWorklet (nengine.js) saat mixer native aktif; S = solo → monitor mesin
    A.setLimiter(KM.settings.masterLimiter !== false);
    // reverb bersama (send/return)
    A.reverb = ctx.createConvolver(); A.reverb.buffer = impulse(2.2, 2.5);
    A.reverbRet = ctx.createGain(); A.reverbRet.gain.value = 0.9;
    A.reverb.connect(A.reverbRet); A.reverbRet.connect(A.master.gain); A.reverbRet.connect(A.kx.M.g);
    ['A', 'B'].forEach((b) => { const d = (KM.settings.busDevice || {})[b]; if (d) A.setBusDevice(b, d); });
    A.monitor = ctx.createGain(); A.monitor.connect(ctx.destination);
    A.master.mute.connect(A.monitorSrc = ctx.createGain()); A.monitorSrc.connect(A.monitor);
    A.soloBus.connect(A.monitor);
    A.setMonitor(KM.settings.monitorAudio);
    if (KM.settings.audioOutDevice && ctx.setSinkId) ctx.setSinkId(KM.settings.audioOutDevice).catch(() => {});
    const resume = () => { if (ctx.state !== 'running') ctx.resume().catch(() => {}); };
    ['click', 'keydown', 'pointerdown'].forEach((e) => window.addEventListener(e, resume, { capture: true }));
    setInterval(ctxWatch, 500);
    A.ready = true;
    if (KM.loud) KM.loud.attach(A); // meter LUFS + limiter true-peak
    setInterval(A.updateAuto, 40);
    // plugin eksternal dulu, lalu rantai efek master
    KM.afx.ready = KM.afx.loadAll().catch(() => {}).then(() => A.masterRack.sync(KM.settings.masterFx || []));
  };

  function impulse(sec, decay) {
    const len = Math.round(ctx.sampleRate * sec), buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
    return buf;
  }
  A.setLimiter = (on) => { KM.settings.masterLimiter = !!on; if (A.limiter) { A.limiter.wet.gain.value = on ? 1 : 0; A.limiter.dry.gain.value = on ? 0 : 1; } };
  /** kirim bus A / B ke perangkat output lain (mis. speaker ruangan, in-ear, perekam terpisah) */
  A.busOutEls = {};
  A.setBusDevice = async (b, deviceId) => {
    KM.settings.busDevice = Object.assign({}, KM.settings.busDevice, { [b]: deviceId });
    let el = A.busOutEls[b];
    if (!deviceId) { if (el) { el.pause(); el.srcObject = null; } return; }
    if (!el) { el = A.busOutEls[b] = new Audio(); }
    el.srcObject = A.busOf(b).dest.stream;
    if (A.natOn || !A.busOn(b)) { el.pause(); return; } // mixer native: bus dikirim mesin langsung ke perangkat (natSync); bus nonaktif: tidak dikirim
    try { if (el.setSinkId) await el.setSinkId(deviceId); await el.play(); } catch (e) { KM.toast('Gagal output bus ' + b + ': ' + e.message, 'warn'); }
  };
  A.busOf = (n) => (n === 'A' ? A.busA : n === 'B' ? A.busB : A.master);
  /** Bus A / B aktif? (Pengaturan → Audio). Belum pernah diatur: aktif bila sudah dipakai (perangkat output / input mengirim ke bus itu) */
  A.busOn = (b) => {
    const o = KM.settings.busOn; if (o && b in o) return !!o[b];
    return !!((KM.settings.busDevice || {})[b] || KM.state.inputs.some((i) => i.audio && i.audio[b]));
  };
  A.setBusOn = (b, on) => {
    KM.settings.busOn = Object.assign({ A: A.busOn('A'), B: A.busOn('B') }, KM.settings.busOn, { [b]: !!on });
    const d = (KM.settings.busDevice || {})[b]; if (d) A.setBusDevice(b, d);
    KM.saveSettings(); KM.changed('audio');
  };
  A.setOutDelay = (ms) => { if (!ctx) return; for (const b of [A.master, A.busA, A.busB]) if (b && b.odly) b.odly.delayTime.setTargetAtTime(KM.clamp((ms || 0) / 1000, 0, 2), ctx.currentTime, 0.02); };
  A.setBusVol = (n, v) => { const b = A.busOf(n); b.vol = KM.clamp(v, 0, 100); b.gain.gain.setTargetAtTime(A.volToGain(b.vol), ctx.currentTime, 0.02); KM.changed('audio-vol'); }; // 'audio-vol': panel tidak disusun ulang saat fader Master/Bus digeser
  A.setBusMute = (n, m) => { const b = A.busOf(n); b.muted = m == null ? !b.muted : !!m; b.mute.gain.setTargetAtTime(b.muted ? 0 : 1, ctx.currentTime, 0.01); KM.changed('audio'); };
  // monitor headphone: dari mesin selama mixer native aktif (A.natOn), dari grafik audio KLM bila tidak
  A.setMonitor = (on) => { KM.settings.monitorAudio = !!on; if (A.monitor) A.monitor.gain.value = on && !A.natOn ? 1 : 0; };
  A.setOutputDevice = async (id) => { KM.settings.audioOutDevice = id; KM.saveSettings(); if (ctx && ctx.setSinkId) try { await ctx.setSinkId(id || ''); } catch (e) { KM.toast('Gagal ganti output audio', 'warn'); } };

  // Elemen <video>/<audio> yang suaranya dialirkan ke Web Audio HARUS terus "ditarik" grafik audio: begitu node sumbernya
  // terlepas, Chromium menghentikan jam putar elemen itu — video membeku di 0:00 walau berstatus Play. Ini terjadi saat suara
  // video diambil alih mesin native (PCM): sumber elemen dilepas dari strip → elemen membeku → mesin native (yang mengikuti
  // waktu elemen) ikut membeku. Kini setiap sumber elemen juga tersambung permanen ke penarik bisu (gain 0 → keluaran).
  function nullSink() { if (!A.nullSink) { A.nullSink = ctx.createGain(); A.nullSink.gain.value = 0; A.nullSink.connect(ctx.destination); } return A.nullSink; }
  function elSrc(el) {
    if (el && el.isNMedia) el = el.realEl(); // pemutar maya (Tahap 2): yang ditangkap elemen aslinya (hanya terpakai bila mesin tidak membawa suaranya)
    if (!el._klmSrc) { el._klmSrc = ctx.createMediaElementSource(el); try { el._klmSrc.connect(nullSink()); } catch (e) {} }
    return el._klmSrc;
  }
  A.elSrc = elSrc;
  /** lepas sumber dari strip saja (sambungan ke penarik bisu tetap) */
  function unhook(st) { if (!st || !st.src) return; try { st.src.disconnect(st.trim); } catch (e) { if (!st.src.mediaElement) { try { st.src.disconnect(); } catch (x) {} } } }
  /** sambungkan audio input ke rantai strip */
  A.attach = function (inp, force) {
    A.init();
    let st = A.strips.get(inp.id);
    if (st && !force) return st;
    if (st && force) unhook(st);
    // Suara video dikerjakan mesin native (PCM) → elemen <video>/<audio> TIDAK ditangkap AudioContext (elemen yang ditangkap
    // berhenti maju = gambar beku bila AudioContext tertahan) dan selalu dibisukan (elMute) supaya tidak berbunyi langsung ke
    // speaker (suara dobel). Jalur KLM biasa (tanpa mesin): elemen ditangkap seperti biasa.
    const engAud = engMedia(inp);
    elMute(inp);
    let src = null;
    try {
      if (inp.rt.nAudio && inp.rt.pcmNode) src = inp.rt.pcmNode; // suara didekode / ditangkap mesin video native
      else if (engAud && (inp.rt.el || inp.rt.v) && (inp.type === 'video' || inp.type === 'audiofile' || inp.type === 'urlvideo' || inp.type === 'stream' || inp.type === 'list')) { src = ctx.createGain(); src._klmWait = true; } // menunggu PCM dari mesin: strip sudah tampil (fader bisa diatur), sumber diganti saat PCM tiba
      else if (inp.type === 'video' || inp.type === 'audiofile' || inp.type === 'urlvideo' || inp.type === 'stream') {
        src = elSrc(inp.rt.el);
      } else if (inp.type === 'list') {
        src = elSrc(inp.rt.v);
      } else if (inp.rt.stream && inp.rt.stream.getAudioTracks().length) {
        src = ctx.createMediaStreamSource(inp.rt.stream);
        if (inp.type === 'klmcam' || inp.type === 'call') { // Chrome: track audio WebRTC perlu "dikonsumsi" elemen agar mengalir
          if (!inp.rt.sink) { inp.rt.sink = new Audio(); inp.rt.sink.muted = true; }
          inp.rt.sink.srcObject = inp.rt.stream; inp.rt.sink.play().catch(() => {});
        }
      } else if (inp.rt.pcmNode) src = inp.rt.pcmNode; // suara Mirroring (AirPlay) dari AudioWorklet
      else if (inp.rt.toneSrc) src = inp.rt.toneSrc;
      // sumber dicampur mixer mesin tanpa salinan di KLM (mis. audio capture card kamera native) → strip tetap ada untuk fader & meter
      if (!src && KM.nengine && KM.nengine.audioIdOf && KM.nengine.audioIdOf(inp)) { src = ctx.createGain(); src._klmWait = true; }
    } catch (e) { console.warn('audio attach', e); }
    if (!src) return null;
    elMute(inp);
    if (st && force) { st.src = src; src.connect(st.trim); return st; }

    const trim = ctx.createGain();
    const hpf = ctx.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = 10; hpf.Q.value = 0.7;
    const duck = ctx.createGain(), toRv = ctx.createGain(); toRv.gain.value = 0;
    const lo = ctx.createBiquadFilter(); lo.type = 'lowshelf'; lo.frequency.value = 120;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1200; mid.Q.value = 0.8;
    const hi = ctx.createBiquadFilter(); hi.type = 'highshelf'; hi.frequency.value = 7000;
    const comp = ctx.createDynamicsCompressor();
    const compBypass = ctx.createGain();
    const gate = ctx.createGain();
    const delay = ctx.createDelay(2.0);
    const pan = ctx.createStereoPanner();
    const fader = ctx.createGain();
    const live = ctx.createGain();
    const mute = ctx.createGain();
    const out = ctx.createGain();
    const toM = ctx.createGain(), toA = ctx.createGain(), toB = ctx.createGain(), toSolo = ctx.createGain(), toMM = ctx.createGain();
    // rantai
    src.connect(trim); trim.connect(hpf); hpf.connect(lo); lo.connect(mid); mid.connect(hi);
    const compWet = ctx.createGain();
    hi.connect(comp); comp.connect(compWet); hi.connect(compBypass);
    const gatePre = ctx.createGain(); compWet.connect(gatePre); compBypass.connect(gatePre);
    const gateMeter = ctx.createAnalyser(); gateMeter.fftSize = 512; gatePre.connect(gateMeter);
    const rack = KM.afx.rack(ctx);
    gatePre.connect(gate); gate.connect(rack.input); rack.output.connect(delay); delay.connect(pan); pan.connect(fader); fader.connect(live); live.connect(duck); duck.connect(mute); mute.connect(out);
    out.connect(toRv); toRv.connect(A.reverb);
    out.connect(toM); out.connect(toA); out.connect(toB); out.connect(toSolo);
    out.connect(toMM); toM.connect(A.master.gain); toMM.connect(A.mmBus); toA.connect(A.busA.gain); toB.connect(A.busB.gain); toSolo.connect(A.soloBus);
    const kM = ctx.createGain(), kA = ctx.createGain(), kB = ctx.createGain(), kS = ctx.createGain(); // → bus khusus KLM (lihat A.kx)
    out.connect(kM); out.connect(kA); out.connect(kB); out.connect(kS); kM.connect(A.kx.M.g); kA.connect(A.kx.A.g); kB.connect(A.kx.B.g); kS.connect(A.kx.S.g);
    st = { inp, src, rack, trim, hpf, duck, toRv, duckVal: 1, lo, mid, hi, comp, compWet, compBypass, gate, gateMeter, gateBuf: new Float32Array(512), delay, pan, fader, live, mute, out, toM, toA, toB, toSolo, toMM, kM, kA, kB, kS, nat: '', meter: meterNodes(out), liveVal: 1 };
    A.strips.set(inp.id, st);
    A.apply(inp);
    if (inp.audio.fx && inp.audio.fx.length) Promise.resolve(KM.afx.ready).then(() => rack.sync(inp.audio.fx));
    if (inp.rt.mm && !inp.rt.mm.linked) linkMM(inp);
    KM.changed('audio');
    return st;
  };

  A.attachTone = function (inp) {
    A.init();
    const osc = ctx.createOscillator(); osc.frequency.value = 1000;
    const g = ctx.createGain(); g.gain.value = dbToGain(-20);
    osc.connect(g); osc.start();
    inp.rt.toneSrc = g;
    A.attach(inp);
  };

  A.detach = function (inp) {
    const st = A.strips.get(inp.id); if (!st) return;
    unhook(st); try { st.out.disconnect(); } catch (e) {}
    A.strips.delete(inp.id); KM.changed('audio');
  };

  /** terapkan parameter audio input ke node */
  A.apply = function (inp) {
    const st = A.strips.get(inp.id); if (!st) return;
    const a = inp.audio, t = ctx.currentTime;
    st.trim.gain.setTargetAtTime(dbToGain(a.gain || 0), t, 0.02);
    const eqOn = a.eq && a.eq.on;
    st.lo.gain.value = eqOn ? a.eq.low : 0; st.mid.gain.value = eqOn ? a.eq.mid : 0; st.hi.gain.value = eqOn ? a.eq.high : 0;
    const cOn = a.comp && a.comp.on;
    st.comp.threshold.value = a.comp ? a.comp.thr : -24; st.comp.ratio.value = a.comp ? a.comp.ratio : 4;
    st.comp.attack.value = 0.005; st.comp.release.value = 0.15;
    st.compWet.gain.value = cOn ? 1 : 0;
    st.compBypass.gain.value = cOn ? 0 : 1;
    st.delay.delayTime.setTargetAtTime(KM.clamp((a.delay || 0) / 1000, 0, 2), t, 0.01);
    st.pan.pan.setTargetAtTime(KM.clamp(a.pan || 0, -1, 1), t, 0.02);
    st.fader.gain.setTargetAtTime(A.volToGain(a.vol), t, 0.02);
    st.mute.gain.setTargetAtTime(a.mute ? 0 : 1, t, 0.01);
    st.toM.gain.value = a.M ? 1 : 0; st.toA.gain.value = a.A ? 1 : 0; st.toB.gain.value = a.B ? 1 : 0;
    st.toSolo.gain.value = a.solo ? 1 : 0;
    st.kM.gain.value = a.M && !st.nat ? 1 : 0; st.kA.gain.value = a.A && !st.nat ? 1 : 0; st.kB.gain.value = a.B && !st.nat ? 1 : 0; st.kS.gain.value = a.solo && !st.nat ? 1 : 0;
    // mix-minus: sumber mesin yang tidak punya salinan di KLM datang lewat "_nat" (A.natFeed) — jangan dihitung dua kali
    st.toMM.gain.value = a.M && (!st.nat || (KM.nengine && KM.nengine.klmHasAud && KM.nengine.klmHasAud(st.nat))) ? 1 : 0;
    st.meter.natKey = st.nat || '';
    st.hpf.frequency.setTargetAtTime(a.hpf ? (a.hpfFreq || 90) : 10, t, 0.02);
    st.toRv.gain.setTargetAtTime(st.nat ? 0 : KM.clamp(a.rv || 0, 0, 1), t, 0.02); // sumber mesin: reverb dikerjakan mesin (rv)
    A.updateSolo();
  };

  A.updateSolo = function () {
    if (!A.monitorSrc) return;
    let any = false; for (const st of A.strips.values()) if (st.inp.audio.solo) any = true;
    A.monitorSrc.gain.value = any ? 0 : 1;
  };

  /** Audio-follow-video (Auto) + noise gate, dijalankan berkala */
  // ---------- VIDEO TIDAK BOLEH BEKU KARENA AUDIO ----------
  // Elemen <video> yang suaranya ditangkap grafik audio KLM (MediaElementSource) BERHENTI MAJU bila AudioContext tidak berjalan
  // (tertahan / perangkat suara keluaran hilang / macet) — gambar beku. Jadi:
  //  • suara video dikerjakan mesin native (PCM) → elemen selalu dibisukan (tidak bergantung pada AudioContext sama sekali);
  //  • AudioContext tidak berjalan → semua elemen yang tertangkap dibisukan sementara (gambar tetap jalan), dinyalakan lagi saat pulih;
  //  • AudioContext macet karena perangkat keluaran → coba lanjutkan, lalu kembali ke perangkat bawaan Windows.
  const CW = A.ctxWatch = { ok: true, lastT: -1, stuckAt: 0, healed: false };
  function ctxOk() { return CW.ok; }
  function ctxWatch() {
    const c = A.ctx; if (!c) return;
    const t = c.currentTime, now = performance.now();
    let ok = c.state === 'running';
    if (ok && t === CW.lastT) { if (!CW.stuckAt) CW.stuckAt = now; if (now - CW.stuckAt > 1500) ok = false; } else CW.stuckAt = 0;
    CW.lastT = t;
    if (!ok) {
      if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {});
      if (!CW.healed && CW.badSince && now - CW.badSince > 4000 && c.setSinkId && c.sinkId) { CW.healed = true; c.setSinkId('').catch(() => {}); try { KM.health && KM.health.note && KM.health.note('Audio monitor macet di perangkat terpilih — dipindah ke perangkat bawaan'); } catch (e) {} }
      if (!CW.badSince) CW.badSince = now;
    } else CW.badSince = 0;
    if (ok !== CW.ok) { try { KM.health && KM.health.note && KM.health.note(ok ? 'Audio KLM berjalan lagi' : 'Audio KLM tidak berjalan (' + c.state + ') — video dibisukan sementara agar gambar tidak beku'); } catch (e) {} CW.ok = ok; if (!ok) console.warn('[KLM] AudioContext tidak berjalan (' + c.state + ') — elemen video dibisukan sementara agar gambar tidak beku'); }
    for (const inp of KM.state.inputs) if (inp.rt.el || inp.rt.v) {
      elMute(inp); // juga mengikuti perubahan suara mesin (naud)
      // suara mesin tidak ada (file tanpa audio / galat / mesin mati) → strip dari elemen seperti biasa
      const st0 = A.strips.get(inp.id);
      if ((!st0 || (st0.src && st0.src._klmWait)) && (inp.type === 'video' || inp.type === 'audiofile' || inp.type === 'urlvideo' || inp.type === 'list' || inp.type === 'stream') && !engMedia(inp)) {
        const el = inp.rt.el || inp.rt.v; if (el && el.readyState >= 1) { try { A.attach(inp, !!st0); } catch (e) {} }
      }
    }
  }
  /** suara input media dari mesin native (atau mesin sedang menyala/menyala ulang dan sebentar lagi mengambil alih) */
  function engMedia(inp) { const N = KM.nengine; return !!(N && ((N.mediaAudOn && N.mediaAudOn(inp)) || (N.mediaAudSoon && N.mediaAudSoon(inp)))); }
  A.engMedia = engMedia;
  /** elemen media input dibisukan bila suaranya dari mesin native atau AudioContext sedang tidak berjalan */
  function elMute(inp) {
    const eng = engMedia(inp);
    for (const el of [inp.rt.el, inp.rt.v]) if (el && (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') && !el.srcObject) {
      const st = A.strips.get(inp.id), m = eng || !ctxOk() || !!(inp.rt.pcmNode && st && st.src === inp.rt.pcmNode);
      if (el.muted !== m) el.muted = m;
      // elemen yang sudah tertangkap & macet karena AudioContext tertahan: bisukan lalu "tendang" (lompat ke posisinya sendiri)
      const r = el.isNMedia ? el._el : el; // pemutar maya: yang bisa macet hanya elemen aslinya (mode cadangan)
      if (r && r._klmSrc && !ctxOk() && !r.paused && r.readyState >= 2) {
        const el = r;
        const t = el.currentTime;
        if (el._klmLastT === t) { if ((el._klmStuck = (el._klmStuck || 0) + 1) === 2) { try { el.currentTime = t + 0.001; } catch (e) {} } else if (el._klmStuck === 4) { try { el.pause(); el.play().catch(() => {}); } catch (e) {} } }
        else el._klmStuck = 0;
        el._klmLastT = t;
      } else el._klmStuck = 0;
    }

  }
  A.elMute = elMute;
  A.updateAuto = function () {
    if (!ctx) return;
    const t = ctx.currentTime;
    // auto-ducking: musik turun otomatis saat mic (pemicu) bersuara
    const dk = KM.settings.duck || {};
    let talk = false;
    if (dk.on) for (const st of A.strips.values()) {
      if (!st.inp.audio.duckTrigger || st.inp.audio.mute) continue;
      const m = A.readMeter(st.meter);
      if (A.toDb(Math.max(m.peakL, m.peakR)) > (dk.thr == null ? -35 : dk.thr)) { talk = true; break; }
    }
    if (talk) A.lastTalk = Date.now();
    const ducking = dk.on && Date.now() - (A.lastTalk || 0) < (dk.hold || 600);
    for (const st of A.strips.values()) {
      const target = ducking && st.inp.audio.ducked ? dbToGain(dk.depth == null ? -15 : dk.depth) : 1;
      if (target !== st.duckVal) { st.duckVal = target; st.duck.gain.setTargetAtTime(target, t, target < 1 ? 0.05 : 0.3); }
    }
    for (const st of A.strips.values()) {
      const inp = st.inp, a = inp.audio;
      let target = 1;
      if (a.auto) target = KM.engine.isLive(inp) ? 1 : 0;
      if (target !== st.liveVal) { st.liveVal = target; st.live.gain.setTargetAtTime(target, t, 0.06); }
      if (a.gate && a.gate.on) {
        st.gateMeter.getFloatTimeDomainData(st.gateBuf);
        let pk = 0; for (let i = 0; i < 512; i++) { const v = Math.abs(st.gateBuf[i]); if (v > pk) pk = v; }
        const open = A.toDb(pk) > a.gate.thr;
        st.gate.gain.setTargetAtTime(open ? 1 : 0, t, open ? 0.005 : 0.08);
      } else if (st.gate.gain.value !== 1) st.gate.gain.value = 1;
    }
    try { natSync(); } catch (e) { if (!A._natWarn) { A._natWarn = 1; console.warn('[audio] mixer native', e); } }
  };

  // ---- KLM Native M2: pengaturan strip → mixer audio mesin ----
  const r1 = (v) => Math.round(v * 10) / 10;
  let outDevs = null, outDevAt = 0;
  /** label perangkat keluaran Chromium (deviceId) → nama perangkat untuk mesin ('default' = bawaan Windows; '' = daftar belum siap) */
  function outLabel(id) {
    const now = performance.now();
    if (!outDevs || now - outDevAt > 15000) { outDevAt = now; navigator.mediaDevices.enumerateDevices().then((d) => { outDevs = d.filter((x) => x.kind === 'audiooutput'); }).catch(() => { outDevs = outDevs || []; }); }
    if (!id || id === 'default') return 'default';
    if (!outDevs) return '';
    const d = outDevs.find((x) => x.deviceId === id);
    return (d && (d.label || '').replace(/^(Communications|Komunikasi) - /, '')) || 'default';
  }
  function natSync() {
    const N = KM.nengine; if (!N || !N.mixTick) return;
    const on = N.mixTick();
    if (on !== !!A.natOn) { // pindah jalur: monitor & output bus ke perangkat diambil mesin / dikembalikan ke grafik audio KLM
      A.natOn = on; A.setMonitor(KM.settings.monitorAudio);
      ['A', 'B'].forEach((b) => { const el = A.busOutEls[b], d = (KM.settings.busDevice || {})[b]; if (el && d) { if (on) el.pause(); else A.setBusDevice(b, d); } });
      for (const [k, b] of [['#0', A.master], ['#1', A.busA], ['#2', A.busB]]) b.meter.natKey = on ? k : '';
      KM.changed('audio');
    }
    let anySoloK = false;
    if (on) for (const inp of KM.state.inputs) if (!A.strips.has(inp.id) && N.audioIdOf(inp)) { try { A.attach(inp); } catch (e) {} } // sumber mesin tanpa strip (PCM tidak lagi ke KLM)
    for (const st of A.strips.values()) {
      const inp = st.inp, a = inp.audio;
      // rak efek: efek bawaan dijalankan mesin; hanya plugin .js eksternal / VST yang membuat strip diproses tampilan
      const fx = (a.fx || []).some((x) => x.on !== false) && !(KM.afx && KM.afx.nativeOk(a.fx));
      const eid = on ? N.audioIdOf(inp) : '', id = fx ? '' : eid;
      if (id !== st.nat) { if (st.nat && on) N.aset(st.nat, 's=0,r=1'); st.nat = id; A.apply(inp); }
      if (st.rack && st.rack.setNative) st.rack.setNative(!!id, id);
      if (id) N.afx(id, KM.afx ? KM.afx.spec(a.fx) : '-');
      if (!id) { if (eid) N.aset(eid, 's=0,r=1'); if (a.solo) anySoloK = true; continue; } // ber-efek: PCM mesin diteruskan ke KLM (r=1) dan diproses di sini
      const trim = a.gain || 0, lin = A.volToGain(a.vol) * (st.liveVal == null ? 1 : st.liveVal) * (st.duckVal == null ? 1 : st.duckVal);
      const eq = a.eq && a.eq.on ? a.eq : null, cp = a.comp && a.comp.on ? a.comp : null, gt = a.gate && a.gate.on ? a.gate : null;
      N.aset(id, ['r=0', 'g=' + (lin > 0.00002 ? r1(trim + 20 * Math.log10(lin)) : -100), 'm=' + (a.mute ? 1 : 0), 'p=' + Math.round(KM.clamp(a.pan || 0, -1, 1) * 100) / 100,
        'd=' + Math.round(KM.clamp(a.delay || 0, 0, 2000)), 's=' + ((a.M ? 1 : 0) | (a.A ? 2 : 0) | (a.B ? 4 : 0)), 'solo=' + (a.solo ? 1 : 0),
        'hp=' + (a.hpf ? (a.hpfFreq || 90) : 0), 'eql=' + (eq ? eq.low : 0), 'eqm=' + (eq ? eq.mid : 0), 'eqh=' + (eq ? eq.high : 0),
        // ambang gate/kompresor relatif terhadap trim (di KLM keduanya dipasang SETELAH trim, di mesin sebelum gain)
        'gt=' + (gt ? r1(gt.thr - trim) : -100), 'ct=' + (cp ? r1(cp.thr - trim) : 0), 'cr=' + (cp ? cp.ratio : 1), 'ca=5,cl=150',
        'rv=' + Math.round(KM.clamp(a.rv || 0, 0, 1) * 100) / 100].join(','));
    }
    if (A.masterRack && A.masterRack.setNative) A.masterRack.setNative(on, '_master');
    if (!on) return;
    N.afx('_master', KM.afx ? KM.afx.spec(KM.settings.masterFx) : '-');
    const LD = KM.loud, ceil = LD && LD.ceiling ? LD.ceiling() : -1;
    [A.master, A.busA, A.busB].forEach((b, n) => N.abus(n, 'g=' + (b.vol > 0 ? r1(20 * Math.log10(A.volToGain(b.vol))) : -100) + ',m=' + (b.muted ? 1 : 0) +
      (n === 0 ? ',lim=' + (KM.settings.masterLimiter !== false ? 1 : 0) + ',lc=' + r1(ceil) + ',lr=' + Math.round(+KM.settings.limRelease || 150) : '')));
    N.aset('_klmS', 'g=0,s=0,solo=' + (anySoloK ? 1 : 0));
    // monitor headphone & output bus A/B ke perangkat: langsung dari mesin (tidak bergantung pada AudioContext tampilan)
    const mon = KM.settings.monitorAudio ? outLabel(KM.settings.audioOutDevice) : null;
    if (mon !== '') N.aout(8, mon || '');
    const bd = KM.settings.busDevice || {};
    ['A', 'B'].forEach((b, k) => { const l = bd[b] && A.busOn(b) ? outLabel(bd[b]) : null; if (l !== '') N.aout(k + 1, l || ''); });
    N.amm(KM.state.inputs.some((i) => i.rt.mm)); // mix-minus tamu Call butuh jumlah sumber mesin
    // tamu KLM Call di proses kamera: mix-minus dihitung mesin & dikirim langsung ke proses kamera
    const mmIds = new Set(); for (const i of KM.state.inputs) if (i.type === 'call' && i.rt.host) { const id = N.audioIdOf(i); if (id) mmIds.add(id); }
    if (N.amm2) N.amm2(mmIds);
  }
  // mix-minus: jumlah sumber mesin (tanpa salinan di KLM) → bus mix-minus KLM
  A.natFeed = function (pcm) {
    if (!A.natNode) { if (A.natWait || !KM.pcmMake) return; A.natWait = true; KM.pcmMake(48000).then((n) => { A.natNode = n; n.connect(A.mmBus); }).catch(() => {}).then(() => { A.natWait = false; }); return; }
    A.natNode.port.postMessage(pcm.slice().buffer, []);
  };
  A.natSync = natSync;

  A.set = function (inp, key, val) {
    inp = KM.getInput(inp); if (!inp) return false;
    if (key === 'vol') inp.audio.vol = KM.clamp(+val, 0, 100);
    else if (key === 'mute') inp.audio.mute = val == null ? !inp.audio.mute : !!val;
    else inp.audio[key] = val;
    A.apply(inp); KM.changed('audio');
    return true;
  };

  /** Mix-minus untuk tamu KLM Call: semua audio Master KECUALI suara tamu itu sendiri (tanpa gema) */
  function linkMM(inp) {
    const st = A.strips.get(inp.id), mm = inp.rt.mm;
    if (!st || !mm) return;
    const neg = ctx.createGain(); neg.gain.value = -1;
    st.toM.connect(neg); neg.connect(mm.dest); mm.linked = true;
  }
  A.mixMinus = function (inp) {
    A.init();
    if (!inp.rt.mm) {
      const dest = ctx.createMediaStreamDestination(); dest.channelCount = 2;
      A.mmBus.connect(dest);
      inp.rt.mm = { dest, linked: false };
      linkMM(inp);
    }
    return inp.rt.mm.dest.stream;
  };

  /** stream audio master/bus untuk rekam & streaming */
  A.streamOf = function (bus) { A.init(); return A.busOf(bus || 'M').dest.stream; };
})(window.KM);
