/* KLM - koneksi ke server lokal: KLMCAM (WebRTC latensi rendah), tally, remote HP, relay API */
'use strict';
(function (KM) {
  const S = KM.state;
  const L = KM.link = { ws: null, id: null, peers: new Map(), connected: false, ips: [], ports: {}, slow: [], lastMsg: null };
  // langkah yang lama (>40 ms) dicatat untuk laporan Kesehatan → dicocokkan dengan frame panjang (beku tampilan)
  const slowNote = (t, ms, extra) => { if (ms > 40) { L.slow.push(Object.assign({ at: performance.now() - ms, t, run: Math.round(ms) }, extra || {})); if (L.slow.length > 30) L.slow.shift(); } };
  L.slowNote = slowNote;
  const pcClose = (pc, why) => { if (!pc) return; const t0 = performance.now(); try { pc.close(); } catch (e) {} slowNote('tutup koneksi HP (' + why + ')', performance.now() - t0); };

  function send(o) {
    if (o && typeof o.to === 'string' && o.to.startsWith('net:')) { if (L.net.room) L.net.room.publish('c/' + o.to.slice(4), o); return; } // HP di jaringan lain
    if (L.ws && L.ws.readyState === 1) L.ws.send(JSON.stringify(o));
  }
  L.send = send;

  // ---------- KLMCAM lewat internet (HP di WiFi lain / data seluler) ----------
  // Sinyal lewat NetLink (terenkripsi dengan kode ruang); gambar & suara tetap langsung HP → PC (WebRTC + STUN/TURN).
  L.net = { room: null, online: 0, starting: false, err: '' };
  const netCfg = () => { const st = KM.settings; if (!st.net || typeof st.net !== 'object') st.net = {}; const c = st.net; if (!c.turn) c.turn = { url: '', user: '', pass: '' }; if (!c.page) c.page = 'https://klmthebest10.github.io/klm-mix/web/camera.html'; return c; };
  L.netCfg = netCfg;
  L.netLink = (slot) => { const c = netCfg(); return c.page + '#r=' + (c.room || '') + (slot ? '&s=' + slot : ''); };
  L.netStop = function () {
    if (L.net.room) { try { L.net.room.close(); } catch (e) {} L.net.room = null; }
    L.net.online = 0; clearInterval(L.net.timer);
    for (const p of [...L.peers.values()]) if (p.net) onMsg({ t: 'peer-leave', id: p.id });
    KM.changed('peers');
  };
  L.netStart = async function () {
    const c = netCfg();
    if (!window.KLMNet) { L.net.err = 'modul NetLink tidak termuat'; return false; }
    if (L.net.starting) return false;
    L.netStop(); L.net.starting = true; L.net.err = '';
    try {
      if (!c.room) { c.room = KLMNet.newRoom(); KM.saveSettings(); }
      L.net.room = await KLMNet.join(c.room, ['m'], {
        status: (n) => { L.net.online = n; KM.changed('peers'); },
        message: (m) => { const t0 = performance.now(); try { netMsg(m); } finally { slowNote('internet "' + (m && m.t) + '"', performance.now() - t0); } }
      });
      function netMsg(m) {
          if (!m || !m.id) return;
          const id = 'net:' + String(m.id).slice(0, 40);
          let p = L.peers.get(id);
          if (m.t === 'bye') { if (p) onMsg({ t: 'peer-leave', id }); return; }
          if (!p) {
            if (m.t !== 'hello') return; // belum kenal → tunggu salam berikutnya
            onMsg({ t: 'peer-join', id, role: m.role === 'guest' ? 'guest' : 'camera', name: m.name, slot: m.slot, ip: 'internet', meta: m.meta || {}, net: true });
            p = L.peers.get(id); if (p) p.net = true;
            send({ t: 'welcome', to: id, mixer: true });
            L.bindCams();
          }
          p.seen = KM.now();
          if (m.t !== 'hello') onMsg(Object.assign({}, m, { from: id }));
      }
      // HP yang tidak lagi memberi kabar & videonya tidak tersambung dianggap pergi
      L.net.timer = setInterval(() => { const now = KM.now(); for (const p of [...L.peers.values()]) if (p.net && now - (p.seen || 0) > 15000 && !(p.pc && p.pc.connectionState === 'connected')) onMsg({ t: 'peer-leave', id: p.id }); }, 5000);
      return true;
    } catch (e) { L.net.err = e.message; KM.toast('KLMCAM internet: ' + e.message, 'err', 6000); return false; }
    finally { L.net.starting = false; KM.changed('peers'); }
  };
  L.netToggle = async (on) => { netCfg().on = !!on; KM.saveSettings(); if (on) await L.netStart(); else L.netStop(); };

  // WebRTC disiapkan saat KLM dibuka (layar pembuka): pembuatan koneksi WebRTC PERTAMA di Chromium menyiapkan pustaka WebRTC,
  // dekoder/encoder & jaringan secara sinkron — tercatat 1,6 dtk tampilan macet saat HP pertama menyambung di tengah acara.
  // Sertifikat DTLS dibuat sekali lalu dipakai ulang tiap koneksi HP (tidak dibuat ulang tiap sambung).
  L.rtcWarm = async function () {
    if (!window.RTCPeerConnection || L.warmed) return; L.warmed = true;
    try { L.cert = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' }); } catch (e) {}
    const t0 = performance.now(); let pc = null;
    try { pc = new RTCPeerConnection(L.cert ? { certificates: [L.cert] } : {}); } catch (e) {}
    KM.bootT.rtc = Math.round(performance.now() - t0);
    if (pc) {
      try { pc.addTransceiver('video', { direction: 'recvonly' }); pc.addTransceiver('audio', { direction: 'recvonly' }); await pc.createOffer(); } catch (e) {}
      try { pc.close(); } catch (e) {}
    }
    KM.bootT.rtcAll = Math.round(performance.now() - t0);
  };
  const pcCfg = (ice) => { const c = { iceServers: ice, bundlePolicy: 'max-bundle' }; if (L.cert && (!L.cert.expires || L.cert.expires > Date.now() + 3600e3)) c.certificates = [L.cert]; return c; };
  L.connect = function () {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(proto + '//' + location.host + '/ws');
    L.ws = ws;
    ws.onopen = () => { L.connected = true; send({ t: 'hello', role: 'mixer', name: 'KLM' }); setTimeout(() => pushState(true), 300); KM.changed('link'); };
    ws.onclose = () => { L.connected = false; KM.changed('link'); setTimeout(L.connect, 1500); };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
      const t0 = performance.now(); let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      const t1 = performance.now(); onMsg(m); const t2 = performance.now();
      // pesan yang lama ditangani (laporan Kesehatan mencocokkannya dengan frame panjang): jenis, ukuran, waktu baca & tangani
      if (t2 - t0 > 40 || (e.data && e.data.length > 300000)) { L.slow.push({ at: t0, t: m && m.t, role: m && m.role, size: e.data ? e.data.length : 0, parse: Math.round(t1 - t0), run: Math.round(t2 - t1) }); if (L.slow.length > 30) L.slow.shift(); }
      else { L.lastMsg = { at: t0, t: m && m.t, size: e.data ? e.data.length : 0, run: Math.round(t2 - t1) }; }
    };
    fetch('/info').then((r) => r.json()).then((j) => { L.ips = j.ips || []; L.ports = j.ports || {}; KM.changed('link'); }).catch(() => {});
  };

  async function onMsg(m) {
    switch (m.t) {
      case 'welcome': L.id = m.id; L.ips = m.ips || L.ips; break;
      case 'camhost': hostAvail(!!m.on, m.owned); break; // KLM N6: proses kamera terpisah tersambung / berhenti
      case 'ch-ev': hostEv(m); break;
      case 'sub-text': if (KM.sub) KM.sub.onText(m); break; // teks dari halaman Subtitle Otomatis (Chrome/Edge)
      case 'peer-join': {
        // net: HP di jaringan lain (lewat internet) — HARUS sudah diketahui sebelum kamera dimulai (bindCams → startCam),
        // karena startCam memilih server STUN/TURN berdasarkan ini. Dulu ditandai sesudahnya → HP di jaringan lain
        // menerima 0 server ICE → sambungan video tidak pernah terbentuk.
        const p = { id: m.id, role: m.role, name: m.name, slot: m.slot, ip: m.ip, meta: m.meta || {}, net: !!m.net };
        L.peers.set(m.id, p);
        if (m.role === 'camera' && KM.license && KM.license.locked('klmcam')) { // tanpa lisensi: KLMCAM terkunci
          if (!L._camLockNote) { L._camLockNote = true; KM.toast('🔒 KLMCAM dari HP ditolak: memerlukan lisensi KLM (Bantuan → Lisensi)', 'warn', 7000); }
        } else if (m.role === 'camera') {
          KM.toast('📱 KLMCAM terhubung: ' + (m.name || 'HP') + ' (slot ' + m.slot + ')', 'ok');
          if (KM.settings.autoAddCam && !S.inputs.find((i) => i.type === 'klmcam' && +i.opts.slot === +m.slot)) {
            KM.inputs.create('klmcam', { title: 'KLMCAM ' + m.slot + ' - ' + (m.name || 'HP'), opts: { slot: +m.slot } });
          }
          L.bindCams();
        } else if (m.role === 'guest') {
          KM.toast('📞 Tamu KLM Call masuk: ' + (m.name || 'Tamu') + ' (slot ' + m.slot + ')', 'ok');
          if (!S.inputs.find((i) => i.type === 'call' && +i.opts.slot === +m.slot)) KM.inputs.create('call', { title: 'Call ' + m.slot + ' - ' + (m.name || 'Tamu'), opts: { slot: +m.slot } });
          L.bindCams();
        } else if (m.role === 'remote') { KM.toast('🎛️ Remote terhubung: ' + (m.name || m.ip)); pushState(true); }
        KM.changed('peers');
        break;
      }
      case 'peer-leave': {
        const p = L.peers.get(m.id); L.peers.delete(m.id);
        if (p && (p.role === 'camera' || p.role === 'guest')) {
          if (p.pc) pcClose(p.pc, 'HP keluar');
          H.owned.delete(m.id);
          const inp = S.inputs.find((i) => i.rt.camId === m.id);
          if (inp) { inp.rt.camId = null; if (inp.rt.host) hostUnbind(inp); KM.inputTypes[inp.type].setStream(inp, null); hostSync(); }
          KM.toast((p.role === 'guest' ? '📞 Tamu keluar: ' : '📱 KLMCAM terputus: ') + (p.name || ''), 'warn');
        }
        KM.changed('peers');
        break;
      }
      case 'signal': await onSignal(m); break;
      case 'cam-info': { const p = L.peers.get(m.from); if (p) { p.info = m.info; if (m.info && m.info.zoom) p.zoom = m.info.zoom; KM.changed('peers'); } break; }
      case 'cam-quality': { // kualitas diubah di HP → input KLMCAM di PC ikut, lalu HP menerima balik bitrate milik PC
        const inp = S.inputs.find((i) => i.rt.camId === m.from);
        if (inp && QUALITIES.includes(m.quality)) {
          L.camControl(inp, 'quality', m.quality);
          KM.toast('📱 Kualitas KLMCAM ' + inp.opts.slot + ' diubah dari HP: ' + m.quality.replace('p', 'p '), 'ok', 2500);
          KM.changed('input'); KM.changed('peers');
        }
        break;
      }
      case 'cam-zoom': { // nilai zoom dari HP: hardware (lensa HP) → hanya slider; digital (tanpa zoom hardware) → dipotong di PC
        const inp = S.inputs.find((i) => i.rt.camId === m.from);
        if (inp) {
          const p = L.peers.get(m.from);
          if (p && m.hw != null) { p.zoom = { hw: !!m.hw, min: +m.min || 1, max: +m.max || 5 }; }
          if (m.hw) { inp.rt.dzoom = 1; inp.rt.zoom = +m.z || 1; }
          else { inp.rt.dzoom = Math.max(1, Math.min(8, +m.z || 1)); inp.rt.zoom = inp.rt.dzoom; }
          // slider yang sedang digeser tidak ditimpa (nilai HP datang sedikit terlambat)
          if (Date.now() - (inp.rt.zoomUiAt || 0) > 600) KM.changed('input');
        }
        break;
      }
      case 'fn': {
        let ok = false, msg = '';
        try { const r = await KM.api.exec(m.fn, m.params || {}); ok = r !== false; if (typeof r === 'string') msg = r; }
        catch (e) { msg = e.message; }
        send({ t: 'fn-res', to: m.from, reqId: m.reqId, ok, msg });
        break;
      }
      case 'obs': { // obs-websocket v5 (electron/obsws.js) → src/js/obsws.js
        const r = KM.obs ? await KM.obs.handle(m.req, m.data, m.stats) : { ok: false, code: 207, msg: 'belum siap' };
        send(Object.assign({ t: 'obs-res', to: m.from, reqId: m.reqId }, r));
        break;
      }
      case 'license': KM.license && KM.license.set(m.status); break;
      case 'xml': send({ t: 'xml-res', to: m.from, reqId: m.reqId, ok: true, xml: KM.api.xml() }); break;
      case 'tv-offer': if (KM.tvout) KM.tvout.offer(m); else send({ t: 'tv-res', to: m.from, reqId: m.reqId, ok: false, msg: 'Layar TV belum siap' }); break; // Layar TV Masjid (WHEP)
      case 'tv-bye': KM.tvout && KM.tvout.close(m.id); break;
      case 'get-state': pushState(true, m.from); break;
      case 'sub': { const p = L.peers.get(m.from); if (p) p.sub = { mon: !!m.mon, inputs: !!m.inputs, rate: m.rate || 400 }; break; }
      case 'snap-input': sendInputThumbs(m.from); break;
      case 'utc-status': KM.utc && KM.utc.onStatus(m.status); break;
      case 'score-status': KM.score && KM.score.onStatus(m.status); break;
      case 'utc-shot': { // gambar untuk switcher panel UTC (dibuka dari HP/peramban)
        let data = '';
        try {
          const inp = m.id ? KM.getInput(m.id) : null;
          const src = inp ? inp.rt.thumb : (m.ch === 'pgm' ? KM.engine.prog : KM.engine.prev);
          if (src && src.width) { const w = Math.min(m.w || 854, src.width * 2), h = Math.round(w * src.height / src.width); data = shot(src, w, h, m.q || 0.65).split(',')[1]; }
        } catch (e) {}
        send({ t: 'utc-res', reqId: m.reqId, ok: !!data, data });
        break;
      }
    }
  }

  // ---------- KLMCAM / WebRTC ----------
  L.bindCams = function () {
    for (const inp of S.inputs.filter((i) => i.type === 'klmcam' || i.type === 'call')) {
      if (inp.rt.camId && L.peers.has(inp.rt.camId)) continue;
      const role = inp.type === 'call' ? 'guest' : 'camera';
      // HP yang koneksinya dipegang proses kamera (sesudah tampilan dimuat ulang) didahulukan untuk slot-nya → tidak tersambung ulang
      const free = [...L.peers.values()].filter((p) => p.role === role && +p.slot === +inp.opts.slot && !S.inputs.some((o) => o.rt.camId === p.id));
      const peer = free.find((p) => H.owned.has(p.id)) || free[0];
      if (peer) { if (hostFor(peer)) hostBind(inp, peer); else startCam(inp, peer); }
    }
    hostSync();
  };
  const QUALITIES = ['720p30', '720p60', '1080p30', '1080p60', '1440p30', '2160p30']; // 2160p30 = maks kamera HP (hingga 4K)
  L.QUALITIES = QUALITIES;
  function qualityOf(inp) {
    const q = inp.opts.quality || '1080p30';
    const m = /(\d+)p(\d+)/.exec(q) || [0, 1080, 30];
    // 50/60 fps & resolusi tinggi butuh bitrate lebih besar agar encoder HP tidak menurunkan fps / ketajaman
    // (min 9 Mbps 1080p60, 6 Mbps 720p60, 12 Mbps 1440p, 20 Mbps 4K). Penguat koneksi di HP menahannya di bawah kemampuan Wi-Fi.
    const h = +m[1], f = +m[2], br = inp.opts.bitrate || 6000;
    const floor = h >= 2160 ? 20000 : h >= 1440 ? 12000 : f >= 50 ? (h >= 1080 ? 9000 : 6000) : 0;
    return { height: h, width: Math.round(h * 16 / 9), fps: f, bitrate: Math.max(br, floor), audio: inp.opts.audio !== false };
  }
  function startCam(inp, peer) {
    inp.rt.camId = peer.id;
    if (peer.pc) pcClose(peer.pc, 'sambung ulang');
    const ice = peer.net && window.KLMNet ? KLMNet.ice(netCfg().turn) : []; // LAN: langsung; internet: STUN (+TURN bila diisi)
    // kualitas yang baru dipilih di HP (dikirim saat HP menyambung ulang) dipakai, bukan ditimpa
    if (peer.meta && QUALITIES.includes(peer.meta.quality)) { inp.opts.quality = peer.meta.quality; peer.meta.quality = ''; KM.changed('input'); }
    const tPc = performance.now();
    const pc = new RTCPeerConnection(pcCfg(ice));
    slowNote('buat koneksi HP', performance.now() - tPc);
    peer.pc = pc; peer.inputId = inp.id; clearTimeout(peer.discT);
    pc.onicecandidate = (e) => { if (e.candidate) send({ t: 'signal', to: peer.id, data: { ice: e.candidate } }); };
    const ms = new MediaStream();
    pc.ontrack = (e) => {
      // penyangga sekecil mungkin: video langsung tampil (latensi ±1–2 frame di LAN), audio diberi sedikit agar tidak putus
      const tgt = e.track.kind === 'audio' ? (peer.net ? 60 : 30) : (peer.net ? 30 : 0);
      try { e.receiver.playoutDelayHint = tgt / 1000; } catch (x) {}
      try { e.receiver.jitterBufferTarget = tgt; } catch (x) {}
      ms.addTrack(e.track);
      // mesin video native: salinan frame H.264 terenkode diteruskan ke dekoder GPU (tanpa mengganggu jalur biasa)
      if (e.track.kind === 'video' && inp.type === 'klmcam' && KM.nengine && KM.nengine.kAttach) { try { KM.nengine.kAttach(inp, e.receiver); } catch (x) {} }
      clearTimeout(inp.rt.setT);
      inp.rt.setT = setTimeout(() => KM.inputTypes[inp.type].setStream(inp, ms), 50);
    };
    pc.onconnectionstatechange = () => {
      peer.state = pc.connectionState; KM.changed('peers');
      if (peer.pc !== pc) return;
      clearTimeout(peer.discT);
      if (pc.connectionState === 'connected') peer.fails = 0;
      // putus sesaat (pindah WiFi, sinyal turun): tunggu sebentar lalu sambung ulang otomatis
      if (pc.connectionState === 'disconnected') peer.discT = setTimeout(() => { if (peer.pc === pc && pc.connectionState !== 'connected' && L.peers.has(peer.id)) startCam(inp, peer); }, 3500);
      if (pc.connectionState === 'failed') {
        peer.fails = (peer.fails || 0) + 1;
        KM.toast('KLMCAM ' + inp.opts.slot + ': koneksi gagal' + (peer.net && peer.fails >= 2 ? ' — jaringan HP/PC ini memblokir sambungan langsung; isi server TURN di panel KLMCAM' : ', mencoba ulang…'), 'warn', peer.net ? 7000 : 3000);
        setTimeout(() => { if (peer.pc === pc && L.peers.has(peer.id)) startCam(inp, peer); }, Math.min(1500 * peer.fails, 8000));
      }
    };
    // HP yang membuat offer
    send({ t: inp.type === 'call' ? 'call-start' : 'cam-start', to: peer.id, settings: qualityOf(inp), ice: peer.net ? ice : undefined });
    sendTally();
    KM.changed('peers');
  }
  L.restartCam = (inp) => { if (inp.rt.host && inp.rt.camId) { L.send({ t: 'ch-cmd', op: 'restart', iid: inp.id }); return; } const p = L.peers.get(inp.rt.camId); if (p) startCam(inp, p); else L.bindCams(); };

  // ---------- KLM N6: proses kamera terpisah (camhost) ----------
  // Bila aktif, koneksi WebRTC HP di WiFi yang sama dipegang jendela tersembunyi (proses sendiri): gambarnya langsung ke mesin native,
  // suaranya ke mixer audio mesin + salinan ke strip KLM. Tampilan KLM dimuat ulang / crash → HP tetap tersambung & tetap tayang.
  // HP lewat internet (NetLink) tetap ditangani tampilan KLM.
  const H = L.host = { avail: false, owned: new Set(), sent: '', st: new Map(), rf: new Map(), pv: new Map(), asked: null, downAt: 0 };
  L.hostSetting = () => KM.isElectron && KM.settings.camProcess !== false && KM.settings.nativeEngine === true;
  const hostReady = () => !!(KM.nengine && KM.nengine.kWant && KM.nengine.kWant());
  const hostFor = (peer) => H.avail && !peer.net && L.hostSetting() && (H.owned.has(peer.id) || hostReady());
  L.hostOn = (inp) => !!(inp && inp.rt.host);
  // tampilan KLM meminta proses utama menyalakan / mematikan proses kamera sesuai pengaturan
  L.hostEnsure = function () {
    if (!KM.isElectron || !window.klm || !window.klm.invoke) return;
    const want = L.hostSetting(); if (H.asked === want) return; H.asked = want;
    window.klm.invoke('camhost:set', want).catch(() => {});
  };
  function hostAvail(on, owned) {
    H.avail = on;
    if (on) { if (owned) H.owned = new Set(owned); H.sent = ''; setTimeout(() => { L.bindCams(); hostSync(true); }, 0); }
    else { // proses kamera berhenti → HP-nya diberi "mixer-gone" oleh server; tampilan KLM mengambil alih
      H.owned.clear(); H.sent = '';
      for (const inp of S.inputs) if (inp.rt.host) { hostUnbind(inp); inp.rt.camId = null; }
      for (const r of [...H.rf.values(), ...H.pv.values()]) try { r.pc.close(); } catch (e) {}
      H.rf.clear(); H.pv.clear();
      setTimeout(() => L.bindCams(), 300);
    }
    KM.changed('peers');
  }
  function hostBind(inp, peer) {
    if (peer.pc) { pcClose(peer.pc, 'pindah ke proses kamera'); peer.pc = null; }
    inp.rt.camId = peer.id; inp.rt.host = true; peer.inputId = inp.id; peer.host = true; clearTimeout(peer.discT);
    if (peer.meta && QUALITIES.includes(peer.meta.quality)) { inp.opts.quality = peer.meta.quality; peer.meta.quality = ''; KM.changed('input'); }
    if (inp.rt.stream) KM.inputTypes[inp.type].setStream(inp, null);
    if (KM.nengine && KM.nengine.kHost) KM.nengine.kHost(inp, true);
    sendTally(); KM.changed('peers');
  }
  function hostUnbind(inp) {
    inp.rt.host = false;
    if (inp.rt.pcmNode) { try { inp.rt.pcmNode.port.close(); inp.rt.pcmNode.disconnect(); } catch (e) {} inp.rt.pcmNode = null; inp.rt.pcmWait = false; }
    inp.rt.nAudio = false; inp.rt.nAudioId = null; const p = L.peers.get(inp.rt.camId); if (p) { p.host = false; p.state = ''; }
    if (KM.nengine && KM.nengine.kHost) KM.nengine.kHost(inp, false);
    const r = H.rf.get(inp.id); if (r) { try { r.pc.close(); } catch (e) {} H.rf.delete(inp.id); }
    const v = H.pv.get(inp.id); if (v) { try { v.pc.close(); } catch (e) {} H.pv.delete(inp.id); send({ t: 'ch-cmd', op: 'pv', iid: inp.id, stop: 1 }); }
    if (inp.rt.stream) KM.inputTypes[inp.type].setStream(inp, null);
  }
  // salinan gambar kecil (≤360p) dari proses kamera → kartu input, kanvas KLM, gambar untuk remote & return feed Call tetap berisi kamera
  function pvEnsure(inp) {
    const r0 = H.pv.get(inp.id); if (r0 && r0.pc.connectionState !== 'failed' && r0.pc.connectionState !== 'closed') return;
    const pc = new RTCPeerConnection(pcCfg([])), r = { pc }; H.pv.set(inp.id, r);
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.ontrack = (e) => { try { e.receiver.jitterBufferTarget = 0; } catch (x) {} if (H.pv.get(inp.id) === r && inp.rt.host) KM.inputTypes[inp.type].setStream(inp, new MediaStream([e.track])); };
    pc.onicecandidate = (e) => { if (e.candidate) send({ t: 'ch-cmd', op: 'pv', iid: inp.id, ice: e.candidate }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && H.pv.get(inp.id) === r) { H.pv.delete(inp.id); setTimeout(() => { if (inp.rt.host) pvEnsure(inp); }, 2000); } };
    (async () => { try { const o = await pc.createOffer(); await pc.setLocalDescription(o); send({ t: 'ch-cmd', op: 'pv', iid: inp.id, sdp: pc.localDescription }); } catch (e) { console.warn('[KLM] salinan kamera', e); } })();
  }
  const audIdOf = (inp) => 'H' + String(inp.id).replace(/[^\w]/g, '').slice(0, 30);
  L.hostAudId = audIdOf;
  /** daftar input ↔ HP → proses kamera (dikirim hanya bila berubah) */
  function hostSync(force) {
    if (!H.avail || KM.restoring || location.hash === '#pulih') return; // sesi sedang dipulihkan → tunggu (input lama dihapus & dibuat ulang)
    const cams = S.inputs.filter((i) => i.rt.host && i.rt.camId && L.peers.has(i.rt.camId)).map((i) => ({
      iid: i.id, kid: 'k' + String(i.id).replace(/[^\w]/g, '').slice(0, 30), aid: audIdOf(i), type: i.type, slot: +i.opts.slot, peer: i.rt.camId,
      settings: qualityOf(i), rfKbps: KM.settings.callReturnKbps || 1500 }));
    const msg = { t: 'ch-cmd', op: 'set', cams, out: [+KM.settings.width || 1920, +KM.settings.height || 1080] };
    for (const i of S.inputs) if (i.type === 'call' && i.rt.host && i.rt.camId) rfEnsure(i);
    const js = JSON.stringify(msg); const changed = force || js !== H.sent;
    if (changed) { H.sent = js; send(msg); }
    for (const i of S.inputs) if (i.rt.host && i.rt.camId) pvEnsure(i); // sesudah "set": proses kamera sudah tahu input-nya
    return; if (!force && js === H.sent) return; H.sent = js; send(msg);
  }
  L.hostSync = hostSync;
  function hostEv(m) {
    if (m.ev === 'state') {
      const seen = new Set();
      for (const c of m.conns || []) {
        seen.add(c.id); H.owned.add(c.id);
        const p = L.peers.get(c.id); if (!p) continue;
        p.host = true; p.state = c.state; p.talk = c.talk; p.fails = c.fails;
      }
      for (const id of [...H.owned]) if (!seen.has(id)) H.owned.delete(id);
      KM.changed('peers');
    } else if (m.ev === 'rf') rfSig(m);
    else if (m.ev === 'pv') { const r = H.pv.get(m.iid); if (r) (async () => { try { if (m.sdp) await r.pc.setRemoteDescription(m.sdp); else if (m.ice) await r.pc.addIceCandidate(m.ice); } catch (e) {} })(); }
  }
  // KLM Call: return feed (Program + mix-minus) ke proses kamera lewat loopback lokal → diteruskan ke tamu
  function rfEnsure(inp) {
    const r0 = H.rf.get(inp.id); if (r0 && r0.pc.connectionState !== 'failed' && r0.pc.connectionState !== 'closed') return;
    let rv = null, ra = null;
    try { rv = KM.engine.programStream().getVideoTracks()[0]; ra = KM.audio.mixMinus(inp).getAudioTracks()[0]; } catch (e) {}
    if (!rv && !ra) return;
    const pc = new RTCPeerConnection(pcCfg([])), r = { pc }; H.rf.set(inp.id, r);
    for (const tr of [rv, ra]) if (tr) {
      const t = pc.addTransceiver(tr, { direction: 'sendonly' });
      if (tr.kind === 'video') { try { const p = t.sender.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; p.encodings[0].maxBitrate = 4000000; p.encodings[0].scaleResolutionDownBy = Math.max(1, KM.settings.height / 540); p.encodings[0].maxFramerate = 25; t.sender.setParameters(p).catch(() => {}); } catch (e) {} }
    }
    pc.onicecandidate = (e) => { if (e.candidate) send({ t: 'ch-cmd', op: 'rf', iid: inp.id, ice: e.candidate }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && H.rf.get(inp.id) === r) { H.rf.delete(inp.id); setTimeout(() => { if (inp.rt.host) rfEnsure(inp); }, 2000); } };
    (async () => { try { const o = await pc.createOffer(); await pc.setLocalDescription(o); send({ t: 'ch-cmd', op: 'rf', iid: inp.id, sdp: pc.localDescription }); } catch (e) { console.warn('[KLM] return feed', e); } })();
  }
  async function rfSig(m) {
    const r = H.rf.get(m.iid); if (!r) return;
    try { if (m.sdp) await r.pc.setRemoteDescription(m.sdp); else if (m.ice) await r.pc.addIceCandidate(m.ice); } catch (e) {}
  }
  // tiap 3 dtk: proses kamera menyala lagi / mesin native baru siap → HP yang masih dipegang tampilan dipindah (bila tidak sedang tayang)
  setInterval(() => {
    L.hostEnsure();
    if (!H.avail) return;
    // mesin native mati lama (>12 dtk, mis. gagal menyala lagi): gambar dari proses kamera tidak bisa tayang → tampilan KLM mengambil alih
    const hosted = S.inputs.filter((i) => i.rt.host);
    if (hosted.length && !hostReady()) { if (!H.downAt) H.downAt = Date.now(); else if (Date.now() - H.downAt > 12000) { H.downAt = 0; for (const i of hosted) { H.owned.delete(i.rt.camId); hostUnbind(i); i.rt.camId = null; } KM.toast('Mesin native mati — KLMCAM/Call diambil alih tampilan KLM', 'warn', 6000); L.bindCams(); return; } }
    else H.downAt = 0;
    for (const inp of S.inputs) {
      if ((inp.type !== 'klmcam' && inp.type !== 'call') || inp.rt.host || !inp.rt.camId) continue;
      const p = L.peers.get(inp.rt.camId); if (!p || !hostFor(p) || !hostReady() || KM.engine.isLive(inp)) continue;
      hostBind(inp, p);
    }
    hostSync();
  }, 3000);

  async function onSignal(m) {
    const p = L.peers.get(m.from); if (!p || !p.pc) return;
    const d = m.data;
    try {
      if (d.sdp) {
        await p.pc.setRemoteDescription(d.sdp);
        const inp = KM.getInput(p.inputId);
        if (d.sdp.type === 'offer' && inp && inp.type === 'call') attachReturn(p.pc, inp);
        if (d.sdp.type === 'offer' && inp && inp.type === 'klmcam' && KM.talk) KM.talk.attach(p.pc, d.sdp.sdp, p.id); // jalur talkback sutradara → HP
        if (d.sdp.type === 'offer') {
          const ans = await p.pc.createAnswer();
          await p.pc.setLocalDescription(ans);
          send({ t: 'signal', to: p.id, data: { sdp: p.pc.localDescription } });
        }
      } else if (d.ice) await p.pc.addIceCandidate(d.ice);
    } catch (e) { console.warn('signal', e); }
  }

  /** KLM Call: kirim balik program (return feed) + audio mix-minus ke tamu */
  function attachReturn(pc, inp) {
    const rv = KM.engine.programStream().getVideoTracks()[0];
    const ra = KM.audio.mixMinus(inp).getAudioTracks()[0];
    pc.getTransceivers().forEach((t) => {
      const kind = t.receiver.track && t.receiver.track.kind;
      const tr = kind === 'video' ? rv : kind === 'audio' ? ra : null;
      if (!tr) return;
      try { t.direction = 'sendrecv'; t.sender.replaceTrack(tr); } catch (e) {}
      if (kind === 'video') setTimeout(() => {
        try {
          const prm = t.sender.getParameters(); if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
          prm.encodings[0].maxBitrate = (KM.settings.callReturnKbps || 1500) * 1000;
          prm.encodings[0].scaleResolutionDownBy = Math.max(1, KM.settings.height / 540);
          prm.encodings[0].maxFramerate = 25;
          t.sender.setParameters(prm);
        } catch (e) {}
      }, 500);
    });
  }

  /** kirim perintah kontrol kamera ke HP (zoom, torch, ganti kamera, kualitas, fokus) */
  L.camControl = function (inp, cmd, value) {
    inp = KM.getInput(inp); if (!inp) return false;
    // kualitas tetap disimpan walau HP belum tersambung → dikirim saat HP menyambung (cam-start)
    if (cmd === 'quality') { if (QUALITIES.includes(value)) inp.opts.quality = value; if (!inp.rt.camId) return false; send({ t: 'cam-ctl', to: inp.rt.camId, cmd: 'settings', value: qualityOf(inp) }); return true; }
    if (!inp.rt.camId) return false;
    if (cmd === 'switch') { // arah tujuan dikirim (bukan sekadar "balik") agar tombol tidak berlawanan dengan HP
      const p = L.peers.get(inp.rt.camId), cur = p && p.info && p.info.facing;
      if (value !== 'user' && value !== 'environment') value = cur === 'user' ? 'environment' : cur === 'environment' ? 'user' : 1;
    }
    send({ t: 'cam-ctl', to: inp.rt.camId, cmd, value }); return true;
  };
  // rentang zoom HP (hardware: sesuai lensa; digital: 1–5×) & pengiriman zoom yang dibatasi ±25×/detik (slider digeser cepat)
  L.zoomRange = (inp) => { const p = inp && inp.rt.camId && L.peers.get(inp.rt.camId), z = p && p.zoom; return z ? { min: Math.max(0.1, +z.min || 1), max: Math.max((+z.min || 1) + 0.1, +z.max || 5), hw: !!z.hw } : { min: 1, max: 5, hw: false }; };
  L.zoomTo = function (inp, v) {
    inp = KM.getInput(inp); if (!inp) return;
    const r = L.zoomRange(inp); v = Math.max(r.min, Math.min(r.max, +v || 1));
    inp.rt.zoom = v; inp.rt.zoomUiAt = Date.now(); inp.rt.zoomWant = v;
    if (inp.rt.zoomT) return;
    const go = () => { inp.rt.zoomT = 0; const w = inp.rt.zoomWant; if (w == null) return; inp.rt.zoomWant = null; L.camControl(inp, 'zoom', +w.toFixed(3)); inp.rt.zoomT = setTimeout(go, 40); };
    go();
  };
  L.camFacing = (inp) => { const p = inp && inp.rt.camId && L.peers.get(inp.rt.camId); return (p && p.info && p.info.facing) || ''; };

  // ---------- tally ke HP & TCP ----------
  let lastTally = '';
  function sendTally() {
    for (const inp of S.inputs) {
      if ((inp.type !== 'klmcam' && inp.type !== 'call') || !inp.rt.camId) continue;
      const st = KM.engine.tallyOf(inp);
      if (inp.rt.tallySent !== st) { inp.rt.tallySent = st; send({ t: 'tally', to: inp.rt.camId, state: st }); }
    }
    const str = S.inputs.map((i) => { const t = KM.engine.tallyOf(i); return t === 'program' ? '1' : t === 'preview' ? '2' : '0'; }).join('');
    if (str !== lastTally) { lastTally = str; send({ t: 'tally-str', str }); }
  }
  L.sendTally = sendTally;
  KM.on('tally', sendTally);
  KM.on('change', (w) => { if (w === 'preview' || w === 'program' || w === 'inputs') { S.inputs.forEach((i) => { i.rt.tallySent = null; }); sendTally(); } });

  // ---------- state & thumbnail untuk remote ----------
  function hasRemote() { for (const p of L.peers.values()) if (p.role === 'remote') return true; return false; }
  function snapState() {
    const A = KM.audio;
    return {
      inputs: S.inputs.map((i, n) => ({
        id: i.id, num: n + 1, title: i.title, type: i.type, tally: KM.engine.tallyOf(i),
        playable: KM.inputs.isPlayable(i), playing: KM.inputs.isPlaying(i), loop: !!i.loop,
        audio: KM.inputs.hasAudio(i) ? { vol: i.audio.vol, mute: i.audio.mute, auto: i.audio.auto } : null,
        title_: i.type === 'title' ? { template: i.opts.template, theme: i.opts.theme, fields: KM.titles.fields(i), defs: KM.titles.defs(i), listLen: i.opts.list.length, listIdx: i.opts.listIdx } : null,
        cam: i.type === 'klmcam' ? { slot: i.opts.slot, online: !!i.rt.camId, quality: i.opts.quality } : null
      })),
      previewId: S.previewId, programId: S.programId,
      overlays: S.overlays.map((o) => ({ inputId: o.inputId, on: o.phase === 'in' || o.phase === 'on' })),
      ftb: S.ftb.on, rec: S.recording, stream: S.streaming, mc: S.multicorder, srt: S.srt ? KM.rec.srtStatus : '',
      transitions: KM.settings.transitions, tbar: S.tbar,
      master: A.master ? { vol: A.master.vol, mute: A.master.muted } : null,
      replay: { enabled: KM.replay.enabled, events: KM.replay.events.map((e) => ({ id: e.id, name: e.name, sec: e.sec })), playing: KM.replay.playing, speed: KM.replay.speed },
      playlist: { running: KM.playlist.running, idx: KM.playlist.idx, len: KM.playlist.items.length },
      utc: KM.utc && KM.utc.status ? { has: KM.utc.has(), onAir: KM.utc.onAir(), eventName: KM.utc.status.eventName, visible: KM.utc.status.visible, oc: KM.utc.status.oc ? KM.utc.status.oc.kind : null } : { has: !!(KM.utc && KM.utc.has()) },
      score: KM.score ? { has: KM.score.has(), onAir: KM.score.onAir() } : null,
      fps: KM.settings.fps, res: KM.settings.width + 'x' + KM.settings.height
    };
  }
  L.snapState = snapState;
  function pushState(force, to) {
    // selalu ke server: switcher panel UTC KLM Acara memakai daftar input & preview/program KLM
    if (!force && !hasRemote() && Date.now() - (pushState.t || 0) < 250) { clearTimeout(pushState.tm); pushState.tm = setTimeout(() => pushState(false), 260); return; }
    pushState.t = Date.now();
    const msg = { t: 'state', state: snapState() };
    if (to) msg.to = to; else msg.bcast = 'remote';
    send(msg);
  }
  KM.on('change-debounced', () => pushState(false));
  KM.on('tally', () => pushState(false));

  const tc = document.createElement('canvas'); tc.width = 384; tc.height = 216; const tx = tc.getContext('2d');
  function shot(src, w, h, q) { tc.width = w; tc.height = h; KM.engine.drawContain(tx, src, 0, 0, w, h); return tc.toDataURL('image/jpeg', q || 0.6); }
  // hanya kirim gambar ke HP yang sedang menampilkannya (hemat data, baterai & CPU)
  const wants = (k) => [...L.peers.values()].filter((p) => p.role === 'remote' && (!p.sub || p.sub[k]));
  let monT = 0;
  setInterval(() => {
    const list = wants('mon'); if (!list.length || !KM.engine.prog) return;
    const now = Date.now(), rate = Math.min(...list.map((p) => (p.sub && p.sub.rate) || 400));
    if (now - monT < rate) return; monT = now;
    const msg = { t: 'thumbs', preview: shot(KM.engine.prev, 384, 216, 0.55), program: shot(KM.engine.prog, 384, 216, 0.55) };
    list.forEach((p) => send(Object.assign({ to: p.id }, msg)));
  }, 200);
  function sendInputThumbs(to) {
    const thumbs = {};
    S.inputs.forEach((i) => { if (i.rt.thumb) thumbs[i.id] = shot(i.rt.thumb, 192, 108, 0.5); });
    send({ t: 'input-thumbs', to, thumbs });
  }
  setInterval(() => {
    const list = wants('inputs'); if (!list.length) return;
    const thumbs = {};
    S.inputs.forEach((i) => { if (i.rt.thumb) thumbs[i.id] = shot(i.rt.thumb, 192, 108, 0.5); });
    list.forEach((p) => send({ t: 'input-thumbs', to: p.id, thumbs }));
  }, 2500);
})(window.KM);
