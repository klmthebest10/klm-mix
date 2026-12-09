/* KLM - Instant Replay (buffer berputar + event + slow motion) dan Playlist otomatis */
'use strict';
(function (KM) {
  const S = KM.state;

  // ================= INSTANT REPLAY =================
  const RP = KM.replay = {
    buf: [], events: [], enabled: false, cur: null, idx: 0, speed: 1, playing: false, lastT: 0, lastCap: 0, refs: new Map(), pending: 0
  };
  let cap, capCtx;
  const capFps = () => Math.min(30, KM.settings.fps);

  function ref(b, d) { const n = (RP.refs.get(b) || 0) + d; if (n <= 0) { RP.refs.delete(b); try { b.close(); } catch (e) {} } else RP.refs.set(b, n); }

  // ---- KLM Native N3: replay multi-kamera di mesin native ----
  // Program + sampai 4 kamera dienkode terus (GPU) ke penyangga memori mesin. "Tandai" memotong N detik terakhir SEMUA sudut ke
  // file; event diputar sebagai video (slow-motion halus, ganti sudut kapan saja) — tidak memaksa kanvas Program KLM dicat.
  RP.native = false; RP.angles = []; RP.vid = null; RP.angle = 0;
  const N = () => KM.nengine;
  function camsFor() {
    const rs = KM.settings.replay, l = (rs.cams && rs.cams.length ? rs.cams.map((id) => KM.getInput(id)) : S.inputs.filter((i) => ['camera', 'klmcam', 'call', 'stream'].includes(i.type))).filter(Boolean);
    return l.filter((i) => N().eidOf && N().eidOf(i)).slice(0, 4);
  }
  function nativeOn() {
    const n = N(); if (!n || !n.ringUsable || !n.ringUsable() || KM.settings.replay.native === false) return false;
    const secs = KM.settings.replay.seconds || 15;
    RP.angles = [{ rid: 'p', name: 'Program', inputId: '' }].concat(camsFor().map((i, k) => ({ rid: 'c' + k, name: KM.inputNum(i) + '. ' + i.title, inputId: i.id })));
    RP.angles = RP.angles.filter((a) => n.ringStart(a.rid, a.inputId ? KM.getInput(a.inputId) : null, secs));
    return RP.angles.length > 0;
  }
  RP.nativeLost = () => { if (RP.native && RP.enabled) { RP.enabled = false; RP.native = false; KM.toast('Replay: mesin native berhenti — buffer dimatikan', 'warn'); KM.changed('replay'); } };
  RP.setEnabled = function (on) {
    const want = on == null ? !RP.enabled : !!on;
    if (want === RP.enabled) return;
    if (!want) { if (RP.native) RP.angles.forEach((a) => N().ringStop(a.rid)); RP.native = false; RP.enabled = false; RP.buf.forEach((f) => ref(f.bmp, -1)); RP.buf = []; KM.toast('Buffer replay dimatikan'); KM.changed('replay'); return; }
    RP.enabled = true; RP.native = nativeOn();
    KM.toast('Buffer replay aktif (' + KM.settings.replay.seconds + ' detik' + (RP.native ? ', mesin native: ' + RP.angles.map((a) => a.name).join(', ') : '') + ')');
    KM.changed('replay');
  };
  function vidEl() {
    if (RP.vid) return RP.vid;
    const v = RP.vid = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.onended = () => { RP.playing = false; KM.changed('replay'); if (RP.returnTo) { const back = RP.returnTo; RP.returnTo = null; const t = KM.settings.transitions[0]; KM.engine.transition(t.type, t.dur, back); } };
    return v;
  }
  function vidLoad(ev, keepT) {
    const v = vidEl(), a = ev.angles[Math.min(ev.angle || 0, ev.angles.length - 1)]; if (!a) return;
    const t = keepT ? v.currentTime : 0, play = RP.playing;
    if (v.dataset.src !== a.url) { v.dataset.src = a.url; v.src = a.url; v.onloadedmetadata = () => { try { v.currentTime = Math.min(t, (v.duration || t) - 0.05); } catch (e) {} v.playbackRate = RP.speed; if (play) v.play().catch(() => {}); }; }
    v.playbackRate = RP.speed;
  }
  /** ganti sudut kamera event yang sedang dimuat (posisi waktu dipertahankan) */
  RP.setAngle = function (i) { const ev = RP.cur; if (!ev || !ev.native) return false; ev.angle = KM.clamp(+i || 0, 0, ev.angles.length - 1); vidLoad(ev, true); KM.changed('replay'); return true; };

  RP.capture = function () {
    const now = KM.now();
    if (RP.native) return; // penyangga di mesin native
    // putar
    if (RP.playing && RP.cur) {
      const dt = (now - RP.lastT) / 1000; RP.lastT = now;
      RP.idx += dt * capFps() * RP.speed;
      if (RP.idx >= RP.cur.frames.length - 1) {
        RP.idx = RP.cur.frames.length - 1; RP.playing = false; KM.changed('replay');
        if (RP.returnTo) { const back = RP.returnTo; RP.returnTo = null; const t = KM.settings.transitions[0]; KM.engine.transition(t.type, t.dur, back); }
      }
    }
    if (!RP.enabled) return;
    if (now - RP.lastCap < 1000 / capFps() - 2 || RP.pending > 3) return;
    RP.lastCap = now;
    const rs = KM.settings.replay;
    if (!cap) { cap = document.createElement('canvas'); capCtx = cap.getContext('2d', { alpha: false }); }
    if (cap.width !== rs.width || cap.height !== rs.height) { cap.width = rs.width; cap.height = rs.height; }
    capCtx.fillStyle = '#000'; capCtx.fillRect(0, 0, cap.width, cap.height);
    if (rs.source === 'program' || !rs.source) capCtx.drawImage(KM.engine.prog, 0, 0, cap.width, cap.height);
    else { const inp = KM.getInput(rs.source); if (inp) KM.engine.drawInputRect(capCtx, inp, 0, 0, cap.width, cap.height, 0); }
    RP.pending++;
    createImageBitmap(cap).then((bmp) => {
      RP.pending--;
      RP.refs.set(bmp, 1);
      RP.buf.push({ bmp, t: Date.now() });
      const max = Math.round(rs.seconds * capFps());
      while (RP.buf.length > max) ref(RP.buf.shift().bmp, -1);
    }).catch(() => { RP.pending--; });
  };

  /** tandai event: N detik terakhir */
  RP.mark = function (seconds, name) {
    if (RP.native && RP.enabled) { // potong N detik terakhir semua sudut di mesin → file
      const sec = seconds || 8, ev = { id: KM.uid(), native: true, name: name || ('Event ' + (RP.events.length + 1) + ' • ' + new Date().toLocaleTimeString('id-ID')), frames: [], sec, angles: [], angle: 0 };
      ev.ready = (async () => {
        const folder = KM.joinPath(await KM.defaultFolder('rec'), 'Replay'), st = KM.stamp();
        for (const a of RP.angles) {
          const r = await N().ringSave(a.rid, sec, KM.joinPath(folder, 'Replay-' + st + '-' + a.rid + '.mpg'));
          if (r.path) ev.angles.push({ name: a.name, path: r.path, url: KM.fileUrl(r.path), inputId: a.inputId }); else console.warn('[replay] sudut ' + a.name, r.err);
          if (r.secs) ev.sec = r.secs;
        }
        if (!ev.angles.length) { RP.events = RP.events.filter((e) => e !== ev); KM.toast('Replay: belum ada data di penyangga (tunggu 2 detik)', 'warn'); }
        KM.changed('replay'); return ev.angles.length > 0;
      })();
      RP.events.unshift(ev); while (RP.events.length > 20) RP.events.pop();
      KM.toast('Replay event disimpan (' + sec + ' dtk, ' + RP.angles.length + ' sudut)'); KM.changed('replay');
      return ev;
    }
    if (!RP.buf.length) { KM.toast('Buffer replay kosong — aktifkan dulu', 'warn'); return null; }
    const n = Math.min(RP.buf.length, Math.round((seconds || 8) * capFps()));
    const frames = RP.buf.slice(-n).map((f) => { ref(f.bmp, 1); return f.bmp; });
    const ev = { id: KM.uid(), name: name || ('Event ' + (RP.events.length + 1) + ' • ' + new Date().toLocaleTimeString('id-ID')), frames, sec: n / capFps() };
    RP.events.unshift(ev);
    while (RP.events.length > 20) { const old = RP.events.pop(); old.frames.forEach((b) => ref(b, -1)); }
    KM.changed('replay');
    KM.toast('Replay event disimpan (' + ev.sec.toFixed(1) + ' dtk)');
    return ev;
  };
  RP.remove = function (id) {
    const i = RP.events.findIndex((e) => e.id === id); if (i < 0) return;
    const ev = RP.events.splice(i, 1)[0]; if (RP.cur === ev) { RP.cur = null; if (RP.vid) { RP.vid.pause(); RP.vid.removeAttribute('src'); RP.vid.dataset.src = ''; } }
    ev.frames.forEach((b) => ref(b, -1)); KM.changed('replay');
  };
  RP.load = function (id) {
    const ev = id ? RP.events.find((e) => e.id === id) : RP.events[0];
    if (!ev) return false; RP.cur = ev; RP.idx = 0;
    if (ev.native) ev.ready.then((ok) => { if (ok && RP.cur === ev) vidLoad(ev, false); });
    KM.changed('replay'); return true;
  };
  RP.play = function (id) {
    if (id || !RP.cur) if (!RP.load(id)) return false;
    if (RP.cur.native) { const ev = RP.cur; RP.playing = true; ev.ready.then((ok) => { if (!ok || RP.cur !== ev) return; vidLoad(ev, false); const v = vidEl(); if (v.ended) v.currentTime = 0; v.playbackRate = RP.speed; v.play().catch(() => {}); }); KM.changed('replay'); return true; }
    if (RP.idx >= RP.cur.frames.length - 1) RP.idx = 0;
    RP.playing = true; RP.lastT = KM.now(); KM.changed('replay'); return true;
  };
  RP.pause = () => { RP.playing = false; if (RP.vid) RP.vid.pause(); KM.changed('replay'); };
  RP.restart = () => { RP.idx = 0; if (RP.vid) RP.vid.currentTime = 0; };
  RP.setSpeed = (s) => { RP.speed = KM.clamp(+s || 1, 0.05, 4); if (RP.vid) RP.vid.playbackRate = Math.max(0.0625, RP.speed); KM.changed('replay'); };
  /** putar event ke program lewat transisi, lalu otomatis kembali */
  RP.playToProgram = function (id, autoReturn) {
    let inp = S.inputs.find((i) => i.type === 'replay');
    if (!inp) inp = KM.inputs.create('replay', { title: 'Instant Replay' });
    if (!RP.load(id)) { KM.toast('Belum ada event replay', 'warn'); return false; }
    RP.returnTo = autoReturn !== false ? S.programId : null;
    const sg = KM.settings.stingers[0];
    if (sg && KM.getInput(sg.inputId)) KM.engine.transition('stinger1', 0, inp.id, { keepPreview: true });
    else { const t = KM.settings.transitions[0]; KM.engine.transition(t.type, t.dur, inp.id, { keepPreview: true }); }
    RP.idx = 0; RP.playing = true; RP.lastT = KM.now();
    if (RP.cur.native) RP.play();
    return true;
  };
  RP.source = function () {
    if (RP.cur && RP.cur.native) { const v = RP.vid; return v && v.readyState >= 2 && v.videoWidth ? { src: v, w: v.videoWidth, h: v.videoHeight } : null; }
    if (!RP.cur || !RP.cur.frames.length) return null;
    const b = RP.cur.frames[Math.max(0, Math.min(RP.cur.frames.length - 1, Math.floor(RP.idx)))];
    return { src: b, w: b.width, h: b.height };
  };

  // ================= PLAYLIST =================
  const PL = KM.playlist = { items: [], idx: -1, running: false, t0: 0, type: 'fade', dur: 800, loop: true };
  PL.add = (inputId, dur) => { PL.items.push({ inputId, dur: dur == null ? 10 : dur }); KM.changed('playlist'); };
  PL.removeAt = (i) => { PL.items.splice(i, 1); KM.changed('playlist'); };
  PL.goto = function (i) {
    if (!PL.items.length) return;
    if (i >= PL.items.length) { if (!PL.loop) return PL.stop(); i = 0; }
    if (i < 0) i = PL.items.length - 1;
    PL.idx = i; PL.t0 = KM.now();
    const it = PL.items[i], inp = KM.getInput(it.inputId);
    if (!inp) return PL.goto(i + 1);
    if (inp.id === S.programId) { KM.inputs.restart(inp); KM.inputs.play(inp); }
    else KM.engine.transition(PL.type, PL.dur, inp.id, { keepPreview: true });
    KM.changed('playlist');
  };
  PL.start = function () { if (!PL.items.length) { KM.toast('Playlist kosong', 'warn'); return; } PL.running = true; PL.goto(PL.idx < 0 ? 0 : PL.idx); };
  PL.stop = function () { PL.running = false; KM.changed('playlist'); };
  PL.next = () => PL.goto(PL.idx + 1);
  PL.prev = () => PL.goto(PL.idx - 1);
  setInterval(() => {
    if (!PL.running || PL.idx < 0) return;
    const it = PL.items[PL.idx]; if (!it) return;
    if (it.dur > 0 && KM.now() - PL.t0 >= it.dur * 1000) PL.next();
  }, 200);
  KM.on('input-ended', (inp) => {
    if (!PL.running || PL.idx < 0) return;
    const it = PL.items[PL.idx];
    if (it && it.inputId === inp.id && !(it.dur > 0)) PL.next();
  });
})(window.KM);
