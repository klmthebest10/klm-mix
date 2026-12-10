/* KLM N6 — proses kamera terpisah (jendela tersembunyi, proses renderer sendiri).
   Memegang koneksi WebRTC KLMCAM & KLM Call dari HP di WiFi yang sama. Tampilan KLM (mixer) hanya memberi tahu
   "input mana ↔ HP mana" (ch-cmd set); gambar HP langsung ke mesin video native (pekerja KLMCAM → proses utama), suaranya ke
   mixer audio mesin + salinannya ke tampilan KLM. Tampilan KLM dimuat ulang / crash → koneksi di sini tidak terputus.
   Sinyal: server meneruskan pesan "signal" HP ke pemilik koneksinya (camhost bila camhost yang mengirim cam-start). */
'use strict';
(function () {
  const TOKEN = (/[#&]t=([0-9a-f]+)/.exec(location.hash) || [])[1] || '';
  const peers = new Map();   // id HP → { id, role, slot, name, ip }
  const binds = new Map();   // id input → { iid, kid, aid, type, slot, peer, settings, out }
  const conns = new Map();   // id HP → { pc, iid, kid, aid, type, state, fails, talk, discT, audio:{...}, rf }
  const rfs = new Map();     // id input Call → { pc, v, a } return feed dari tampilan KLM (loopback lokal)
  const pvs = new Map();     // id input → { pc, t } salinan gambar kecil (≤360p) ke tampilan KLM: kartu input, kanvas KLM, return feed Call
  let ws = null, cert = null, kWorker = null, actx = null, pcmMod = null, out = [1920, 1080];
  const talk = { dev: '', gain: 1.4, mic: null, src: null, pre: null, on: new Set(), g: new Map() };

  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  const ev = (o) => send(Object.assign({ t: 'ch-ev' }, o));
  let stT = 0;
  function pushState() { // keadaan koneksi → tampilan KLM (panel KLMCAM, tally, talkback)
    clearTimeout(stT);
    stT = setTimeout(() => ev({ ev: 'state', conns: [...conns].map(([id, c]) => ({ id, iid: c.iid, state: c.state, fails: c.fails || 0, talk: !!c.talk, aud: !!(c.audio && c.audio.n) })) }), 30);
  }
  setInterval(pushState, 3000);

  // ---------- pekerja KLMCAM (sama dengan tampilan KLM: frame jadi NV12 → MessagePort → proses utama → mesin) ----------
  function kw() {
    if (kWorker) return kWorker;
    kWorker = new Worker(URL.createObjectURL(new Blob([window.KLM_KR], { type: 'text/javascript' })));
    const ch = new MessageChannel(); window.postMessage('klm-kport', '*', [ch.port2]); kWorker.postMessage({ port: ch.port1 }, [ch.port1]);
    kWorker.postMessage({ out });
    return kWorker;
  }
  function vAttach(c, track) {
    const w = kw(), t2 = track.clone();
    try { w.postMessage({ add: c.kid, on: true, track: t2 }, [t2]); }
    catch (e) { try { const rd = new MediaStreamTrackProcessor({ track: t2, maxBufferSize: 2 }).readable; w.postMessage({ add: c.kid, on: true, readable: rd }, [rd]); } catch (e2) { console.error('[camhost] video ke mesin: ' + e2.message); } }
    c.vkid = c.kid; c.vt = track;
    pvApply(c);
  }
  function vDetach(c) { if (!c.vkid) return; if (kWorker) kWorker.postMessage({ del: c.vkid }); window.klmh.cmd('kdecoff ' + c.vkid); c.vkid = ''; }

  // ---------- suara HP → PCM s16 48 kHz stereo (per ±21 ms) → mesin + tampilan KLM ----------
  const PW = `class P extends AudioWorkletProcessor { constructor() { super(); this.b = new Int16Array(2048); this.n = 0; }
    process(inp) { const c = inp[0], l = c && c[0], r = c && (c[1] || c[0]); if (!l) return true;
      for (let i = 0; i < l.length; i++) { this.b[this.n * 2] = Math.max(-1, Math.min(1, l[i])) * 32767 | 0; this.b[this.n * 2 + 1] = Math.max(-1, Math.min(1, r[i])) * 32767 | 0;
        if (++this.n >= 1024) { this.port.postMessage(this.b.buffer, [this.b.buffer]); this.b = new Int16Array(2048); this.n = 0; } }
      return true; } } registerProcessor('klm-hpcm', P);
    // pemutar PCM mix-minus dari mesin (s16 48 kHz stereo) — penyangga ±60 ms, kurang data = sunyi
    class Q extends AudioWorkletProcessor { constructor() { super(); this.q = []; this.off = 0; this.len = 0; this.port.onmessage = (e) => { const a = new Int16Array(e.data); this.q.push(a); this.len += a.length / 2; while (this.len > 9600) { const x = this.q.shift(); this.len -= (x.length / 2) - this.off / 2; this.off = 0; } }; this.go = false; }
      process(i, o) { const L = o[0][0], R = o[0][1] || o[0][0]; if (!this.go && this.len < 2880) { L.fill(0); R.fill(0); return true; } this.go = true;
        for (let k = 0; k < L.length; k++) { const a = this.q[0]; if (!a) { L[k] = R[k] = 0; this.go = this.len > 0; continue; } L[k] = a[this.off] / 32768; R[k] = a[this.off + 1] / 32768; this.off += 2; this.len--; if (this.off >= a.length) { this.q.shift(); this.off = 0; } }
        return true; } } registerProcessor('klm-mmplay', Q);`;
  async function ctx() {
    if (!actx) { actx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }); }
    if (actx.state !== 'running') { try { await actx.resume(); } catch (e) {} }
    if (!pcmMod) pcmMod = actx.audioWorklet.addModule(URL.createObjectURL(new Blob([PW], { type: 'text/javascript' })));
    await pcmMod; return actx;
  }
  async function aAttach(c, track) {
    aDetach(c);
    const a = c.audio = { n: 0, el: new Audio(), src: null, node: null, z: null };
    a.el.muted = true; a.el.srcObject = new MediaStream([track]); a.el.play().catch(() => {}); // Chromium: trek audio WebRTC harus "dikonsumsi" elemen
    try {
      const cx = await ctx(); if (c.audio !== a) return;
      a.src = cx.createMediaStreamSource(new MediaStream([track]));
      a.node = new AudioWorkletNode(cx, 'klm-hpcm', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
      a.z = cx.createGain(); a.z.gain.value = 0; a.src.connect(a.node); a.node.connect(a.z); a.z.connect(cx.destination);
      a.node.port.onmessage = (e) => { if (c.audio !== a || !c.aid) return; a.n++; window.klmh.pcm(c.aid, e.data); if (a.n === 1) pushState(); };
    } catch (e) { console.error('[camhost] audio: ' + e.message); }
  }
  function aDetach(c) {
    const a = c.audio; c.audio = null; if (!a) return;
    try { a.node && (a.node.port.onmessage = null); a.src && a.src.disconnect(); a.node && a.node.disconnect(); a.z && a.z.disconnect(); } catch (e) {}
    try { a.el.srcObject = null; } catch (e) {}
  }

  // ---------- talkback: mic sutradara → HP (dibuka di proses ini agar tetap jalan walau tampilan dimuat ulang) ----------
  async function talkMic() {
    if (talk.pre) return true;
    const cx = await ctx();
    try { talk.mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: talk.dev ? { exact: talk.dev } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch (e) { try { talk.mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e2) { console.error('[camhost] mic talkback: ' + e2.message); return false; } }
    talk.src = cx.createMediaStreamSource(talk.mic); talk.pre = cx.createGain(); talk.pre.gain.value = talk.gain; talk.src.connect(talk.pre);
    for (const g of talk.g.values()) talk.pre.connect(g.g);
    return true;
  }
  function talkTrack(pid) {
    let g = talk.g.get(pid);
    if (!g) { const gg = actx.createGain(); gg.gain.value = 0; const d = actx.createMediaStreamDestination(); d.channelCount = 1; gg.connect(d); if (talk.pre) talk.pre.connect(gg); g = { g: gg, d }; talk.g.set(pid, g); }
    return g.d.stream.getAudioTracks()[0];
  }
  function talkAttach(c, pid, sdp) {
    try {
      const mids = []; for (const s of String(sdp || '').split(/\r?\nm=/).slice(1)) if (/^audio /.test(s) && /\r?\na=recvonly/.test(s)) { const m = /\r?\na=mid:(\S+)/.exec(s); if (m) mids.push(m[1]); }
      if (!mids.length || !actx) return;
      const t = c.pc.getTransceivers().find((x) => mids.includes(x.mid)); if (!t) return;
      t.direction = 'sendonly'; t.sender.replaceTrack(talkTrack(pid)); c.talk = true; pushState();
    } catch (e) { console.error('[camhost] talkback: ' + e.message); }
  }
  async function talkSet(ids, on, dev, gain) {
    if (dev != null && dev !== talk.dev) { talk.dev = dev; if (talk.mic) { talk.mic.getTracks().forEach((t) => t.stop()); try { talk.src.disconnect(); } catch (e) {} talk.mic = talk.src = talk.pre = null; } }
    if (gain) { talk.gain = +gain; if (talk.pre) talk.pre.gain.value = talk.gain; }
    if (on && !(await talkMic())) return;
    if (!actx) return;
    for (const [pid, g] of talk.g) g.g.gain.setTargetAtTime(on && ids.includes(pid) ? 1 : 0, actx.currentTime, on ? 0.02 : 0.05);
  }

  // ---------- salinan gambar kecil ke tampilan KLM (loopback lokal; tampilan memintanya, dibuat ulang tiap tampilan dimuat) ----------
  function pvApply(c) {
    const r = pvs.get(c.iid); if (!r || !r.t) return;
    try { r.t.sender.replaceTrack(c.vt && c.vt.readyState === 'live' ? c.vt : null); } catch (e) {}
    setTimeout(() => { try { const p = r.t.sender.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; const h = (c.vt && c.vt.getSettings && c.vt.getSettings().height) || (binds.get(c.iid) && binds.get(c.iid).settings && binds.get(c.iid).settings.height) || 720;
      p.encodings[0].scaleResolutionDownBy = Math.max(1, h / 360); p.encodings[0].maxBitrate = 1500000; p.encodings[0].maxFramerate = 30; r.t.sender.setParameters(p).catch(() => {}); } catch (e) {} }, 300);
  }
  async function pvSignal(m) {
    let r = pvs.get(m.iid);
    if (m.sdp && m.sdp.type === 'offer') {
      if (r) try { r.pc.close(); } catch (e) {}
      const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' }); r = { pc, t: null }; pvs.set(m.iid, r);
      pc.onicecandidate = (e) => { if (e.candidate) ev({ ev: 'pv', iid: m.iid, ice: e.candidate }); };
      pc.onconnectionstatechange = () => { if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && pvs.get(m.iid) === r) pvs.delete(m.iid); };
      await pc.setRemoteDescription(m.sdp);
      r.t = pc.getTransceivers().find((t) => t.receiver.track && t.receiver.track.kind === 'video') || null;
      if (r.t) r.t.direction = 'sendonly';
      for (const c of conns.values()) if (c.iid === m.iid) pvApply(c);
      if (r.t && !conns.size) try { r.t.sender.replaceTrack(null); } catch (e) {}
      const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
      ev({ ev: 'pv', iid: m.iid, sdp: pc.localDescription });
    } else if (m.ice && r) { try { await r.pc.addIceCandidate(m.ice); } catch (e) {} }
    else if (m.stop && r) { try { r.pc.close(); } catch (e) {} pvs.delete(m.iid); }
  }

  // ---------- KLM Call: mix-minus dari mesin native (Tahap 1) ----------
  const mms = new Map(); // id audio tamu (H…) → { node, dest, track }
  if (window.klmh.onMm) window.klmh.onMm(async (id, pcm) => {
    let m = mms.get(id);
    if (!m) {
      m = { wait: true }; mms.set(id, m);
      try { const cx = await ctx(); m.node = new AudioWorkletNode(cx, 'klm-mmplay', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] }); m.dest = cx.createMediaStreamDestination(); m.node.connect(m.dest); m.track = m.dest.stream.getAudioTracks()[0]; }
      catch (e) { console.error('[camhost] mix-minus: ' + e.message); }
      m.wait = false; for (const c of conns.values()) if (c.aid === id) { c.mmTrack = m.track; rfApply(c); }
    }
    m.at = performance.now();
    if (m.node) { const b = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm); m.node.port.postMessage(b.slice().buffer, []); }
  });
  // mesin berhenti mengirim (> 3 dtk) → kembali ke mix-minus dari tampilan
  setInterval(() => { const t = performance.now(); for (const [id, m] of mms) if (m.track && t - (m.at || 0) > 3000) { mms.delete(id); try { m.node.disconnect(); } catch (e) {} for (const c of conns.values()) if (c.aid === id) { c.mmTrack = null; rfApply(c); } } }, 1000);
  // ---------- KLM Call: return feed (Program + mix-minus) dari tampilan KLM lewat loopback lokal ----------
  function rfApply(c) {
    const r = rfs.get(c.iid); if (!c.pc || c.type !== 'call') return;
    for (const t of c.pc.getTransceivers()) {
      const kind = t.receiver.track && t.receiver.track.kind; if (kind !== 'video' && kind !== 'audio') continue;
      const tr = kind === 'video' ? (r ? r.v : null) : (c.mmTrack || (r ? r.a : null)); // suara: mix-minus mesin bila ada
      try { if (t.direction !== 'sendrecv') t.direction = 'sendrecv'; t.sender.replaceTrack(tr || null); } catch (e) {}
      if (kind === 'video' && tr) setTimeout(() => { try { const p = t.sender.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; p.encodings[0].maxBitrate = (c.rfKbps || 1500) * 1000; p.encodings[0].maxFramerate = 25; t.sender.setParameters(p).catch(() => {}); } catch (e) {} }, 400);
    }
  }
  async function rfSignal(m) {
    let r = rfs.get(m.iid);
    if (m.sdp && m.sdp.type === 'offer') {
      if (r) try { r.pc.close(); } catch (e) {}
      const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
      r = { pc, v: null, a: null }; rfs.set(m.iid, r);
      pc.ontrack = (e) => { if (e.track.kind === 'video') r.v = e.track; else r.a = e.track; try { e.receiver.jitterBufferTarget = 0; } catch (x) {} for (const c of conns.values()) if (c.iid === m.iid) rfApply(c); };
      pc.onicecandidate = (e) => { if (e.candidate) ev({ ev: 'rf', iid: m.iid, ice: e.candidate }); };
      pc.onconnectionstatechange = () => { if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && rfs.get(m.iid) === r) { rfs.delete(m.iid); for (const c of conns.values()) if (c.iid === m.iid) rfApply(c); } };
      await pc.setRemoteDescription(m.sdp); const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
      ev({ ev: 'rf', iid: m.iid, sdp: pc.localDescription });
    } else if (m.ice && r) { try { await r.pc.addIceCandidate(m.ice); } catch (e) {} }
    else if (m.stop && r) { try { r.pc.close(); } catch (e) {} rfs.delete(m.iid); for (const c of conns.values()) if (c.iid === m.iid) rfApply(c); }
  }

  // ---------- koneksi HP ----------
  function close(pid, why) {
    const c = conns.get(pid); if (!c) return;
    conns.delete(pid); clearTimeout(c.discT);
    vDetach(c); aDetach(c);
    try { c.pc.close(); } catch (e) {}
    const g = talk.g.get(pid); if (g) { try { g.g.disconnect(); } catch (e) {} talk.g.delete(pid); }
    pushState();
  }
  function start(b) {
    const p = peers.get(b.peer); if (!p) return;
    close(b.peer, 'sambung ulang');
    const pc = new RTCPeerConnection(Object.assign({ iceServers: [], bundlePolicy: 'max-bundle' }, cert ? { certificates: [cert] } : {}));
    const c = { pc, iid: b.iid, kid: b.kid, aid: b.aid, type: b.type, state: 'new', fails: (conns.get(b.peer) || {}).fails || 0, talk: false, rfKbps: b.rfKbps, audio: null, vkid: '', mmTrack: (mms.get(b.aid) || {}).track || null };
    conns.set(b.peer, c);
    pc.onicecandidate = (e) => { if (e.candidate) send({ t: 'signal', to: b.peer, data: { ice: e.candidate } }); };
    pc.ontrack = (e) => {
      const tgt = e.track.kind === 'audio' ? 30 : 0; // LAN: penyangga sekecil mungkin (sama dengan tampilan KLM)
      try { e.receiver.playoutDelayHint = tgt / 1000; } catch (x) {}
      try { e.receiver.jitterBufferTarget = tgt; } catch (x) {}
      if (e.track.kind === 'video') vAttach(c, e.track); else aAttach(c, e.track);
    };
    pc.onconnectionstatechange = () => {
      if (conns.get(b.peer) !== c) return;
      c.state = pc.connectionState; pushState(); clearTimeout(c.discT);
      if (c.state === 'connected') c.fails = 0;
      if (c.state === 'disconnected') c.discT = setTimeout(() => { const bb = binds.get(c.iid); if (conns.get(b.peer) === c && pc.connectionState !== 'connected' && bb && peers.has(b.peer)) start(bb); }, 3500);
      if (c.state === 'failed') { c.fails++; setTimeout(() => { const bb = binds.get(c.iid); if (conns.get(b.peer) === c && bb && peers.has(b.peer)) start(bb); }, Math.min(1500 * c.fails, 8000)); }
    };
    send({ t: b.type === 'call' ? 'call-start' : 'cam-start', to: b.peer, settings: b.settings });
    pushState();
  }
  async function onSignal(m) {
    const c = conns.get(m.from); if (!c) return;
    const d = m.data || {};
    try {
      if (d.sdp) {
        await c.pc.setRemoteDescription(d.sdp);
        if (d.sdp.type === 'offer') {
          if (c.type === 'call') rfApply(c); else talkAttach(c, m.from, d.sdp.sdp);
          const ans = await c.pc.createAnswer(); await c.pc.setLocalDescription(ans);
          send({ t: 'signal', to: m.from, data: { sdp: c.pc.localDescription } });
        }
      } else if (d.ice) await c.pc.addIceCandidate(d.ice);
    } catch (e) { console.warn('[camhost] signal', e); }
  }
  /** daftar input ↔ HP dari tampilan KLM: koneksi yang sama dibiarkan (tidak tersambung ulang), sisanya dibuat / ditutup.
      HP yang sesaat tidak ada di daftar (tampilan sedang memulihkan sesi) diberi tenggang 20 dtk sebelum ditutup. */
  function setBinds(list) {
    binds.clear();
    for (const b of list || []) if (b && b.iid && b.peer && /^k\w{1,40}$/.test(b.kid || '') && /^H\w{1,40}$/.test(b.aid || '')) binds.set(b.iid, b);
    const want = new Map([...binds.values()].map((b) => [b.peer, b]));
    for (const [pid, c] of [...conns]) {
      const b = want.get(pid);
      if (!b) { if (!c.orphanAt) c.orphanAt = Date.now(); continue; }
      c.orphanAt = 0;
      if (b.type !== c.type) { close(pid, 'jenis berubah'); continue; }
      if (c.iid !== b.iid) { c.iid = b.iid; pvApply(c); }
      c.aid = b.aid; c.rfKbps = b.rfKbps; c.mmTrack = (mms.get(b.aid) || {}).track || null;
      if (c.kid !== b.kid) { c.kid = b.kid; const vt = c.pc.getReceivers().map((r) => r.track).find((t) => t && t.kind === 'video' && t.readyState === 'live'); vDetach(c); if (vt) vAttach(c, vt); } // id input berubah
      if (c.type === 'call') rfApply(c);
    }
    for (const b of binds.values()) if (!conns.has(b.peer)) start(b);
    pushState();
  }
  setInterval(() => { const now = Date.now(); for (const [pid, c] of [...conns]) if (c.orphanAt && now - c.orphanAt > 20000) close(pid, 'tidak dipakai'); }, 2000);

  async function onMsg(m) {
    switch (m.t) {
      case 'peer-join': peers.set(m.id, { id: m.id, role: m.role, slot: m.slot, name: m.name, ip: m.ip }); break;
      case 'peer-leave': peers.delete(m.id); close(m.id, 'HP keluar'); break;
      case 'signal': await onSignal(m); break;
      case 'ch-cmd':
        if (m.op === 'set') { if (m.out && m.out[0] > 0) { out = m.out; if (kWorker) kWorker.postMessage({ out }); } setBinds(m.cams); }
        else if (m.op === 'restart') { const b = binds.get(m.iid); if (b) start(b); }
        else if (m.op === 'talk') talkSet(m.ids || [], !!m.on, m.dev, m.gain);
        else if (m.op === 'rf') rfSignal(m);
        else if (m.op === 'pv') pvSignal(m);
        else if (m.op === 'state') pushState();
        break;
    }
  }
  function connect() {
    ws = new WebSocket('ws://' + location.host + '/ws');
    ws.onopen = () => send({ t: 'hello', role: 'camhost', name: 'KLM proses kamera', token: TOKEN });
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } onMsg(m).catch((x) => console.warn('[camhost]', x)); };
    ws.onclose = () => { setTimeout(connect, 1000); };
    ws.onerror = () => {};
  }
  (async () => {
    try { cert = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' }); } catch (e) {}
    ctx().catch(() => {}); // grafik audio siap sebelum HP pertama (talkback dipasang saat offer)
    connect();
  })();
  window.__camhost = { conns, binds, peers, rfs, pvs }; // diagnosa (uji otomatis)
})();
