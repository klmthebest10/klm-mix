/* KLM → Layar TV Masjid, jalur tambahan (opsional): TV / gateway menarik Program langsung dari KLM lewat WebRTC (WHEP
   /klm/whep di server lokal KLM). Jalur utama sekarang sama dengan vMix: SRT ke gateway di PC ini (record.js tvConnect). */
'use strict';
(function (KM) {
  const T = KM.tvout = { peers: new Map(), seq: 0 };
  const MAX = 6; // penarik bersamaan (gateway + TV langsung) — tiap penarik satu encoder WebRTC
  // fitur KHUSUS PEMILIK: tanpa lisensi pemilik Program tidak pernah dibagikan ke Layar TV (server juga menolak WHEP)
  // fitur khusus: lisensi pemilik atau lisensi yang diterbitkan dengan fitur Layar TV Masjid
  const owner = () => !!(KM.license && KM.license.can && KM.license.can('tv'));
  // TV menarik langsung dari KLM (encode WebRTC per TV) — kini hanya bila dinyalakan sendiri; cara utama = SRT ke gateway seperti vMix
  const on = () => owner() && KM.settings.tvOut === true;
  T.owner = owner;
  T.on = on;
  T.count = () => [...T.peers.values()].filter((p) => p.pc.connectionState === 'connected').length;
  T.list = () => [...T.peers.values()].filter((p) => p.pc.connectionState === 'connected').map((p) => p.ip + (p.codec ? ' · ' + p.codec : '') + (p.h ? ' · ' + p.h + 'p' : '') + (p.fps ? ' · ' + p.fps + ' fps' : ''));

  function pushState() { if (KM.link && KM.link.send) KM.link.send({ t: 'tv-state', on: on() }); }
  T.pushState = pushState;
  T.set = function (v) {
    KM.settings.tvOut = !!v; KM.saveSettings(); pushState();
    if (!v) for (const id of [...T.peers.keys()]) close(id);
    KM.changed('tvout');
  };

  // Codec untuk TV: H.264 diutamakan — didekode perangkat keras di Android box murah & didukung HLS gateway (TV beda
  // jaringan). AV1/VP9 terlalu berat bila didekode perangkat lunak (box RK3528: "Too many frames backed up in the
  // decoder" → gambar patah-patah & hilang). Urutan: H.264 (constrained baseline dulu) → VP9 → VP8 → AV1 → lainnya.
  const fmtp = (c) => c.sdpFmtpLine || '';
  function codecRank(c) {
    const m = (c.mimeType || '').toLowerCase();
    if (m === 'video/h264') return /packetization-mode=1/.test(fmtp(c)) ? (/profile-level-id=42e01f/i.test(fmtp(c)) ? 0 : /profile-level-id=42/i.test(fmtp(c)) ? 1 : 2) : 3;
    if (m === 'video/vp9') return /profile-id=[123]/.test(fmtp(c)) ? 6 : 4;
    if (m === 'video/vp8') return 5;
    if (m === 'video/av1') return 7;
    if (/rtx|red|ulpfec|flexfec/.test(m)) return 9;  // tetap disertakan (kirim-ulang paket), paling belakang
    return 8;
  }
  T.codecRank = codecRank;
  // Chromium baru memeriksa setCodecPreferences terhadap kemampuan KIRIM untuk transceiver sendonly (Electron 43);
  // Chromium lama terhadap kemampuan TERIMA. Dicoba keduanya; gagal diam-diam dulu → AV1 terpilih.
  function preferCodecs(t) {
    const lists = [];
    try { if (RTCRtpSender.getCapabilities) lists.push(RTCRtpSender.getCapabilities('video')); } catch (e) {}
    try { if (RTCRtpReceiver.getCapabilities) lists.push(RTCRtpReceiver.getCapabilities('video')); } catch (e) {}
    for (const caps of lists) {
      if (!caps || !caps.codecs || !caps.codecs.length) continue;
      try { t.setCodecPreferences(caps.codecs.slice().sort((a, b) => codecRank(a) - codecRank(b))); return true; } catch (e) { /* coba daftar berikutnya */ }
    }
    return false;
  }
  T.preferCodecs = preferCodecs;
  // Jaring pengaman: urutkan ulang payload m=video di jawaban SDP agar codec terbaik (H.264) di depan
  function sortAnswer(sdp) {
    const lines = sdp.split(/\r\n/); const pt = {}; const fm = {};
    for (const l of lines) {
      let m = /^a=rtpmap:(\d+) ([^/]+)\//.exec(l); if (m) pt[m[1]] = m[2];
      m = /^a=fmtp:(\d+) (.*)$/.exec(l); if (m) fm[m[1]] = m[2];
    }
    return lines.map((l) => {
      const m = /^(m=video \d+ [A-Z/]+ )(.*)$/.exec(l); if (!m) return l;
      const ids = m[2].trim().split(/\s+/);
      const r = (id) => codecRank({ mimeType: 'video/' + (pt[id] || ''), sdpFmtpLine: fm[id] || '' });
      return m[1] + ids.map((id, i) => [id, r(id), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]).join(' ');
    }).join('\r\n');
  }
  T.sortAnswer = sortAnswer;
  // Codec KIRIM dipilih langsung (Chromium 126+: encodings[].codec). Tanpa ini Chromium mengirim codec pertama dari
  // urutan PENAWAR (MediaMTX / TV menaruh AV1 di depan) walau jawaban kita mendahulukan H.264.
  async function pickSendCodec(pc) {
    for (const s of pc.getSenders()) {
      if (!s.track || s.track.kind !== 'video') continue;
      try {
        const prm = s.getParameters();
        const list = (prm.codecs || []).filter((c) => !/rtx|red|ulpfec|flexfec/i.test(c.mimeType));
        if (!list.length) continue;
        const best = list.slice().sort((a, b) => codecRank(a) - codecRank(b))[0];
        if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
        prm.encodings[0].codec = best;
        await s.setParameters(prm);
        return best.mimeType.replace('video/', '').toUpperCase();
      } catch (e) { /* Chromium lama: tidak mendukung pemilihan codec kirim */ }
    }
    return '';
  }
  T.pickSendCodec = pickSendCodec;
  function videoCodec(sdp) {
    const m = /\r\nm=video \d+ [A-Z/]+ (\d+)/.exec(sdp || ''); if (!m) return '';
    const r = new RegExp('a=rtpmap:' + m[1] + ' ([^/]+)/').exec(sdp); return r ? r[1].toUpperCase() : '';
  }
  T.videoCodec = videoCodec;
  const gathered = (pc, ms) => new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, ms);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });

  function close(id) {
    const p = T.peers.get(id); if (!p) return;
    T.peers.delete(id); clearTimeout(p.dc);
    try { p.pc.close(); } catch (e) {}
    KM.changed('tvout');
  }
  T.close = close;

  T.offer = async function (m) {
    const reply = (o) => KM.link.send(Object.assign({ t: 'tv-res', to: m.from, reqId: m.reqId }, o));
    if (!on()) return reply({ ok: false, msg: 'Layar TV dimatikan di KLM' });
    if (T.peers.size >= MAX) { // buang yang sudah putus dulu
      for (const [id, p] of T.peers) if (p.pc.connectionState !== 'connected') close(id);
      if (T.peers.size >= MAX) return reply({ ok: false, full: true, msg: 'Penarik Layar TV penuh (' + MAX + ')' });
    }
    const id = 'tv' + (++T.seq) + Math.random().toString(36).slice(2, 7);
    let pc;
    try {
      pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' }); // jaringan lokal: kandidat host cukup
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      const v = KM.engine.programStream().getVideoTracks()[0];
      let a = null; try { a = KM.audio.streamOf('M').getAudioTracks()[0] || null; } catch (e) {}
      for (const t of pc.getTransceivers()) {
        const kind = t.receiver && t.receiver.track && t.receiver.track.kind;
        const tr = kind === 'video' ? v : kind === 'audio' ? a : null;
        if (!tr) { try { t.direction = 'inactive'; } catch (e) {} continue; }
        t.direction = 'sendonly';
        await t.sender.replaceTrack(tr);
        if (kind === 'video') preferCodecs(t);
      }
      const ans = await pc.createAnswer();
      if (/^(AV1|VP9|VP8|H265)$/.test(videoCodec(ans.sdp)) && /a=rtpmap:\d+ H264\//.test(ans.sdp)) {
        try { await pc.setLocalDescription({ type: 'answer', sdp: sortAnswer(ans.sdp) }); } catch (e) { await pc.setLocalDescription(ans); }
      } else await pc.setLocalDescription(ans);
      const sent = await pickSendCodec(pc);
      // kualitas (720p / 30 fps / bitrate) dipasang SEBELUM tersambung: encoder langsung mulai di ukuran akhirnya.
      // Dulu baru dipasang saat 'connected' → encoder dimulai ulang → frame pertama terlambat >2 dtk
      // (gateway MediaMTX menyerah setelah 2 dtk tanpa frame → TV beda Wi-Fi tidak mendapat jalur ringan).
      tune(pc, +m.fps || 0, +m.h || 0);
      await gathered(pc, 2500);
      const p = { id, pc, ip: m.ip || '', at: Date.now(), dc: 0, codec: sent || videoCodec(pc.localDescription.sdp), fps: +m.fps || 0, h: +m.h || 0 };
      T.peers.set(id, p);
      pc.addEventListener('connectionstatechange', () => {
        const st = pc.connectionState;
        clearTimeout(p.dc);
        if (st === 'failed' || st === 'closed') close(id);
        else if (st === 'disconnected') p.dc = setTimeout(() => close(id), 8000);
        else if (st === 'connected') tune(pc, p.fps, p.h);
        KM.changed('tvout');
      });
      setTimeout(() => { if (T.peers.has(id) && pc.connectionState !== 'connected') close(id); }, 20000); // tak pernah tersambung
      reply({ ok: true, id, sdp: pc.localDescription.sdp });
    } catch (e) {
      try { pc && pc.close(); } catch (x) {}
      reply({ ok: false, msg: 'Program KLM gagal dikirim: ' + (e.message || e) });
    }
  };

  // kualitas untuk TV: resolusi & fps Program dipertahankan, bitrate bawaan 4 Mbps (Pengaturan → SRT / TV).
  // TV yang dekodernya kewalahan meminta fps lebih rendah sendiri (?fps=30, diteruskan server) — box lain tetap penuh.
  function tune(pc, want, maxH) {
    for (const s of pc.getSenders()) {
      if (!s.track || s.track.kind !== 'video') continue;
      try {
        const prm = s.getParameters(); if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
        prm.encodings[0].maxBitrate = (+KM.settings.tvKbps || 4000) * 1000;
        const full = +KM.settings.fps || 30;
        prm.encodings[0].maxFramerate = want > 0 ? Math.min(want, full) : full;
        // TV ringan (?h=720): gambar diperkecil hanya untuk penarik ini; bitrate ikut turun (±2,5 Mbps di 720p)
        const srcH = (s.track.getSettings && s.track.getSettings().height) || 1080;
        if (maxH > 0 && srcH > maxH) {
          prm.encodings[0].scaleResolutionDownBy = srcH / maxH;
          prm.encodings[0].maxBitrate = Math.round(Math.min(prm.encodings[0].maxBitrate, (+KM.settings.tvKbps || 4000) * 1000 * Math.max(0.35, (maxH / srcH) * 1.1)));
        } else delete prm.encodings[0].scaleResolutionDownBy;
        prm.degradationPreference = 'maintain-resolution';  // fps sudah dibatasi; jangan turunkan ketajaman saat bandwidth baru diukur
        s.setParameters(prm).catch(() => {});
      } catch (e) {}
    }
  }

  T.tune = tune;

  // dulu Layar TV memakai SRT publish:klm → kini tidak perlu (SRT tetap bisa dipakai untuk tujuan lain)
  function migrate() {
    // v1.22.0-beta.15: gateway menerima SRT seperti vMix → tarikan WebRTC langsung (2 encode terus-menerus di KLM) dimatikan sekali
    if (!KM.settings.tvSrtMig) { KM.settings.tvSrtMig = 1; if (KM.settings.tvOut) { KM.settings.tvOut = false; pushState(); } KM.saveSettings(); }
    // v1.22.0-beta.19: SRT ke Layar TV tidak lagi menyala sendiri saat KLM dibuka (beta.15–18 menyalakannya otomatis)
    if (!KM.settings.tvSrtAutoOff) { KM.settings.tvSrtAutoOff = 1; const t = KM.settings.srt; if (t && t.streamid === 'publish:vmix' && /^(127\.0\.0\.1|localhost)$/.test(String(t.host || '').trim())) t.autoStart = false; KM.saveSettings(); }
    const c = KM.settings.srt;
    if (c && c.streamid === 'publish:klm' && c.autoStart) { c.autoStart = false; KM.saveSettings(); }
  }

  KM.on('change', (w) => {
    if ((w === 'link' || w === 'license') && KM.link && KM.link.connected) pushState();
    if (w === 'license' && !owner()) for (const id of [...T.peers.keys()]) close(id);
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', migrate); else setTimeout(migrate, 0);
})(window.KM);
