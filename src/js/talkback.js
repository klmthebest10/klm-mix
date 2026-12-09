/* KLM - Talkback: sutradara bicara ke operator KLMCAM (HP) — suara SATU ARAH, tidak masuk siaran/rekaman.
   - Mic talkback dipilih di Pengaturan → Audio (bisa headset terpisah dari mic acara).
   - Tahan tombol "Bicara" di tab KLMCAM (per kamera atau ke semua), atau tahan tombol T di keyboard (ke semua).
   - Jalur: mic → gain per HP → track WebRTC (transceiver audio "talkback" yang ditawarkan HP). Gain 0 saat diam,
     jadi tidak perlu negosiasi ulang; HP mematikan mic-nya sendiri selama sutradara bicara agar suara tidak bocor ke siaran. */
'use strict';
(function (KM) {
  const T = KM.talk = { on: false, target: null, peers: new Map(), level: 0 };
  const cfg = () => { const st = KM.settings; return st.talk || (st.talk = { dev: '', gain: 1.4 }); };
  T.cfg = cfg;
  let mic = null, src = null, pre = null, ana = null, opening = null;

  async function ensureMic() {
    const A = KM.audio; if (!A.ctx) await A.init();
    if (pre) return true;
    if (opening) return opening;
    opening = (async () => {
      try {
        const d = cfg().dev;
        mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: d ? { exact: d } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      } catch (e) {
        try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (e2) { KM.toast('Mic talkback tidak bisa dibuka: ' + e2.message, 'err', 6000); opening = null; return false; }
      }
      src = A.ctx.createMediaStreamSource(mic);
      pre = A.ctx.createGain(); pre.gain.value = +cfg().gain || 1.4;
      ana = A.ctx.createAnalyser(); ana.fftSize = 512;
      src.connect(pre); pre.connect(ana);
      for (const p of T.peers.values()) pre.connect(p.g);
      opening = null; return true;
    })();
    return opening;
  }
  /** jalur suara ke satu HP (dibuat saat HP menyambung; gain 0 = diam) */
  T.trackFor = function (peerId) {
    const A = KM.audio; if (!A.ctx) return null;
    let p = T.peers.get(peerId);
    if (!p) {
      const g = A.ctx.createGain(); g.gain.value = 0;
      const dest = A.ctx.createMediaStreamDestination(); dest.channelCount = 1;
      g.connect(dest); if (pre) pre.connect(g);
      p = { g, dest }; T.peers.set(peerId, p);
    }
    return p.dest.stream.getAudioTracks()[0];
  };
  T.drop = function (peerId) { const p = T.peers.get(peerId); if (!p) return; try { p.g.disconnect(); } catch (e) {} T.peers.delete(peerId); };

  /** HP menawarkan transceiver audio recvonly (talkback) → isi dengan jalur suara sutradara sebelum menjawab */
  T.attach = function (pc, sdp, peerId) {
    try {
      const mids = [], parts = String(sdp || '').split(/\r?\nm=/).slice(1);
      for (const s of parts) if (/^audio /.test(s) && /\r?\na=recvonly/.test(s)) { const m = /\r?\na=mid:(\S+)/.exec(s); if (m) mids.push(m[1]); }
      if (!mids.length) return false;
      const tr = T.trackFor(peerId); if (!tr) return false;
      const t = pc.getTransceivers().find((x) => mids.includes(x.mid));
      if (!t) return false;
      t.direction = 'sendonly'; t.sender.replaceTrack(tr);
      const pe = KM.link.peers.get(peerId); if (pe) pe.talk = true;
      return true;
    } catch (e) { console.warn('[KLM] talkback attach', e); return false; }
  };

  const peerOf = (inp) => (inp && inp.rt && inp.rt.camId ? inp.rt.camId : null);
  const camPeers = () => KM.state.inputs.filter((i) => i.type === 'klmcam' && peerOf(i)).map(peerOf);
  /** mulai bicara: target = id input KLMCAM, atau 'all' */
  T.start = async function (target) {
    target = target || 'all';
    if (!(await ensureMic())) return;
    const ids = target === 'all' ? camPeers() : [peerOf(KM.getInput(target))].filter(Boolean);
    if (!ids.length) { KM.toast('Belum ada HP KLMCAM yang terhubung', 'warn'); return; }
    const noTb = ids.filter((id) => { const pe = KM.link.peers.get(id); return !(pe && pe.talk); });
    if (noTb.length === ids.length) { KM.toast('HP belum mendukung talkback — sambung ulang kamera (↻ Ulang) agar halaman kamera terbaru dimuat', 'warn', 6000); return; }
    const now = KM.audio.ctx.currentTime;
    for (const [id, p] of T.peers) p.g.gain.setTargetAtTime(ids.includes(id) ? 1 : 0, now, 0.02);
    // KLM N6: HP yang koneksinya dipegang proses kamera terpisah → mic dibuka & disalurkan oleh proses itu
    const hosted = ids.filter((id) => { const pe = KM.link.peers.get(id); return pe && pe.host; });
    if (hosted.length) KM.link.send({ t: 'ch-cmd', op: 'talk', ids: hosted, on: true, dev: cfg().dev || '', gain: +cfg().gain || 1.4 });
    T.on = true; T.target = target;
    for (const id of ids) KM.link.send({ t: 'cam-ctl', to: id, cmd: 'talk', value: true });
    KM.changed('talk');
  };
  T.stop = function () {
    if (!T.on) return;
    const now = KM.audio.ctx.currentTime;
    for (const p of T.peers.values()) p.g.gain.setTargetAtTime(0, now, 0.05);
    if ([...KM.link.peers.values()].some((p) => p.host)) KM.link.send({ t: 'ch-cmd', op: 'talk', ids: [], on: false });
    for (const id of camPeers()) KM.link.send({ t: 'cam-ctl', to: id, cmd: 'talk', value: false });
    T.on = false; T.target = null; KM.changed('talk');
  };
  T.meter = function () { if (!ana) return 0; const d = new Float32Array(ana.fftSize); ana.getFloatTimeDomainData(d); let m = 0; for (const v of d) m = Math.max(m, Math.abs(v)); return m; };
  T.setDevice = async function (dev) {
    cfg().dev = dev; KM.saveSettings();
    if (mic) { mic.getTracks().forEach((t) => t.stop()); try { src.disconnect(); } catch (e) {} mic = null; src = null; pre = null; ana = null; await ensureMic(); }
  };

  /** tombol tahan-untuk-bicara (dipakai panel KLMCAM) */
  T.button = function (target, label) {
    const b = KM.h('button.btn.sm.talkb' + (T.on && T.target === target ? '.live' : ''), { title: 'Tahan untuk bicara ke ' + (target === 'all' ? 'semua operator kamera' : 'operator kamera ini') + ' (tidak masuk siaran). Keyboard: tahan T = ke semua' }, KI.el('mic'), label || 'Tahan bicara');
    const up = () => { document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up); T.stop(); };
    b.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); T.start(target); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up); });
    return b;
  };
  // tahan T = bicara ke semua kamera
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyT' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    const t = e.target, tag = (t.tagName || '').toLowerCase(); if (tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable) return;
    if (!KM.state.inputs.some((i) => i.type === 'klmcam')) return;
    e.preventDefault(); T.start('all');
  });
  document.addEventListener('keyup', (e) => { if (e.code === 'KeyT' && T.on) T.stop(); });
  window.addEventListener('blur', () => T.stop());
  KM.on('change', (w) => { if (w === 'peers') for (const id of [...T.peers.keys()]) if (!KM.link.peers.has(id)) T.drop(id); });
})(window.KM);
