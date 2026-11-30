/* KLM - UI utama: kartu input, panel transisi, T-bar, bottom bar, status, shortcut, menu konteks, proyek */
'use strict';
(function (KM) {
  const h = KM.h, $ = KM.$, $$ = KM.$$, S = KM.state;
  const CARD_SEL = '#inputs .card[data-id], #tilesSide .card[data-id], #tilesRow .card[data-id]'; // kartu di daftar input + kotak grid preview (mode Program besar)
  const UI = KM.ui = {};
  // thumbnail yang tidak terlihat (daftar input digulir / workspace UTC terbuka) tidak digambar ulang → hemat GPU saat banyak input
  const thumbIO = window.IntersectionObserver ? new IntersectionObserver((es) => es.forEach((e) => { e.target._vis = e.isIntersecting; }), { rootMargin: '60px' }) : null;

  // ---------- modal ----------
  UI.modal = function (title, body, buttons, cls) {
    const bg = h('div.modal-bg');
    const close = () => { bg.remove(); document.removeEventListener('keydown', esc); m.onclose && m.onclose(); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    const foot = h('div.mf');
    const m = { close, el: null, foot };
    (buttons || [{ label: 'Tutup', cls: 'pri' }]).forEach((b) => foot.appendChild(h('button.btn' + (b.cls ? '.' + b.cls : ''), { onclick: async () => { if (b.fn) { const r = await b.fn(); if (r === false) return; } close(); } }, b.label)));
    const box = h('div.modal' + (cls ? '.' + cls : ''), h('div.mh', title, h('button.x', { onclick: close, title: 'Tutup (Esc)' }, KI.el('x'))), h('div.mb', body), foot);
    m.el = box;
    bg.appendChild(box);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    document.addEventListener('keydown', esc);
    $('#modal-root').appendChild(bg);
    return m;
  };
  UI.confirm = (msg, okLabel) => new Promise((res) => {
    let done = false;
    const m = UI.modal('Konfirmasi', h('div', { style: { fontSize: '14px' } }, msg), [
      { label: 'Batal', fn: () => { done = true; res(false); } },
      { label: okLabel || 'Ya', cls: 'pri', fn: () => { done = true; res(true); } }
    ], 'sm');
    m.onclose = () => { if (!done) res(false); };
  });
  UI.prompt = (msg, val) => new Promise((res) => {
    const inp = h('input', { value: val || '', style: { width: '100%' } });
    let done = false;
    const m = UI.modal(msg, inp, [{ label: 'Batal', fn: () => { done = true; res(null); } }, { label: 'OK', cls: 'pri', fn: () => { done = true; res(inp.value); } }], 'sm');
    m.onclose = () => { if (!done) res(null); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { done = true; res(inp.value); m.close(); } });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  });

  // ---------- menu konteks ----------
  UI.ctxMenu = function (x, y, items) {
    document.querySelectorAll('.ctx').forEach((c) => c.remove());
    const menu = h('div.ctx', items.filter(Boolean).map((it) => it === '-' ? h('hr') : h('button', { onclick: () => { menu.remove(); it.fn(); } }, it.label)));
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
    menu.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
    setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', off); } }), 0);
  };

  // ---------- aksi ----------
  const ACT = UI.actions = {
    'add-input': () => KM.dialogs.addInput(),
    settings: () => KM.dialogs.settings(),
    'settings-stream': () => KM.dialogs.settings('stream'),
    phone: () => UI.dockTab('phone'),
    help: () => KM.dialogs.help(),
    'project-new': () => UI.newProject(),
    'project-open': () => UI.openProject(),
    'project-save': () => UI.saveProject(false),
    'project-saveas': () => UI.saveProject(true),
    'autosave-restore': () => UI.restoreAutosave(true),
    external: () => KM.dialogs.external('program'),
    multiview: () => KM.dialogs.external('multiview'),
    snapshot: () => KM.rec.snapshot(),
    'open-rec-folder': async () => { if (!KM.isElectron) return KM.toast('Rekaman di browser tersimpan ke folder Unduhan'); const f = await KM.defaultFolder('rec'); await window.klm.invoke('file:write-text', KM.joinPath(f, '.klm'), ''); window.klm.invoke('shell:open', f); },
    quickplay: () => KM.engine.quickPlay(S.previewId),
    cut: () => KM.engine.cut(),
    stinger1: () => KM.engine.transition('stinger1', 0),
    stinger2: () => KM.engine.transition('stinger2', 0),
    ftb: () => KM.engine.ftb(),
    record: () => KM.rec.toggleRecording(),
    stream: () => KM.rec.toggleStreaming(), srt: () => KM.rec.toggleSrt(), 'settings-srt': () => KM.dialogs.settings('srt'),
    multicorder: () => KM.rec.toggleMultiCorder(),
    playlist: () => { UI.dockTab('playlist'); KM.playlist.running ? KM.playlist.stop() : KM.playlist.start(); },
    'replay-toggle': () => { UI.dockTab('replay'); KM.replay.setEnabled(); },
    'ovl-off': () => KM.engine.overlayAllOff(),
    ndi: async () => { if (S.ndiOut) return KM.rec.stopNdi(); const r = await KM.rec.startNdi(); if (!r) KM.dialogs.settings('ndi'); },
    'utc-panel': () => UI.utcPanel(), 'utc-close': () => UI.utcPanel(false),
    'utc-air': () => { if (KM.license && KM.license.require('utc')) return; KM.utc.setOnAir(); }, 'utc-hideall': () => KM.utc.cmd('hideall'), 'utc-reload': () => { KM.utc.reload(); KM.toast('Renderer grafis UTC dimuat ulang'); },
    'utc-window': () => {
      const sc = UI.utcMode() === 'score';
      if (KM.license && KM.license.require(sc ? 'score' : 'utc')) return;
      if (sc && !KM.score.port) return KM.toast('Scoreboard belum siap', 'warn');
      UI.utcPanel(false);
      const w = window.open(sc ? KM.score.url('/') : '/utc', sc ? 'klm_score_panel' : 'klm_utc_panel'); if (!w) KM.toast('Jendela diblokir', 'warn');
    },
    'score-air': () => { if (KM.license && KM.license.require('score')) return; KM.score.setOnAir(); },
    'score-arena': () => { if (!KM.score.port) return KM.toast('Scoreboard belum siap', 'warn'); const w = window.open(KM.score.url('/arena'), 'klm_score_arena'); if (!w) KM.toast('Jendela diblokir', 'warn'); }
  };

  // ---------- panel lengkap UTC Acara / UTC Score (aplikasi asli: setting, edit, simpan, tambah & ubah) ----------
  // Keduanya terpisah dan hadir lewat input: tanpa input UTC Acara / UTC Score, panelnya belum ada.
  UI.utcMode = () => (KM.settings.utcMode === 'score' ? 'score' : 'acara');
  const hasMode = (m) => (m === 'score' ? KM.score.has() : KM.utc.has());
  function utcFrame(ws, mode) {
    ws._frames = ws._frames || {};
    let f = ws._frames[mode];
    if (f) return f;
    const src = mode === 'score' ? KM.score.url('/?klm=1') : '/utc';
    if (!src) return null;
    f = document.createElement('iframe'); f.id = mode === 'score' ? 'scoreFrame' : 'utcFrame'; f.src = src; f.hidden = true;
    f.allow = 'camera; microphone; display-capture; clipboard-write; fullscreen';
    f.addEventListener('load', () => {
      try { f.contentWindow.addEventListener('keydown', (e) => { if (e.key === 'F9') { e.preventDefault(); UI.utcPanel(false); } }); } catch (e) {}
      // pengaman panel kosong: halaman "terkunci" (dimuat sebelum lisensi aktif) / gagal dimuat → status lisensi disegarkan lalu dimuat ulang
      setTimeout(() => checkFrame(f, mode), 2500);
    });
    ws.querySelector('.utc-body').appendChild(f); ws._frames[mode] = f; // dibiarkan hidup: state panel tidak hilang saat ditutup / ganti
    if (mode === 'acara') ws._frame = f;
    return f;
  }
  function frameState(f) {
    try {
      const d = f.contentDocument; if (!d || !d.body) return 'kosong';
      if (/terkunci/i.test(d.title || '')) return 'terkunci';
      return (d.body.innerText || '').trim().length > 20 || d.querySelector('main *, #err') ? 'ok' : 'kosong';
    } catch (e) { return 'ok'; } // lintas origin (Score di port lain) → tidak bisa diperiksa, anggap normal
  }
  async function checkFrame(f, mode) {
    if (!f.isConnected) return;
    const st = frameState(f);
    if (st === 'ok') { f._retry = 0; return; }
    f._retry = (f._retry || 0) + 1;
    console.warn('[KLM] panel ' + mode + ' ' + st + ' — memuat ulang (' + f._retry + ')');
    if (KM.license && KM.license.refresh) { try { await KM.license.refresh(); } catch (e) {} }
    if (f._retry <= 3) { const src = mode === 'score' ? KM.score.url('/?klm=1') : '/utc'; f.src = src + (src.includes('?') ? '&' : '?') + 'r=' + Date.now(); }
    else KM.toast('Panel ' + (mode === 'score' ? 'UTC Score' : 'UTC Acara') + ' gagal dimuat (' + st + '). Tekan ⟳ di panel atau buka ulang KLM.', 'warn', 8000);
  }
  // lisensi baru diaktifkan → panel yang sempat dimuat dalam keadaan terkunci dimuat ulang
  UI.reloadUtcFrames = () => { Object.entries(($('#utcWs')._frames) || {}).forEach(([m, f]) => { if (frameState(f) !== 'ok') { f._retry = 0; checkFrame(f, m); } }); };
  UI.utcFrameReady = (mode) => !!(($('#utcWs')._frames || {})[mode]);
  // panel scoreboard disiapkan diam-diam di belakang saat input UTC Score ada → tombol cepat langsung jalan
  UI.prepScorePanel = () => { if (KM.score.has() && KM.score.port) utcFrame($('#utcWs'), 'score'); };
  UI.utcPanel = function (show, mode) {
    const ws = $('#utcWs');
    if (!mode) {
      const pv = KM.getInput(S.previewId);
      mode = pv && pv.type === 'score' ? 'score' : pv && pv.type === 'utc' ? 'acara' : (hasMode(UI.utcMode()) ? UI.utcMode() : KM.utc.has() ? 'acara' : KM.score.has() ? 'score' : '');
    }
    show = show == null ? (ws.hidden || ws.dataset.mode !== mode) : !!show;
    if (show && KM.license && KM.license.require(mode === 'score' ? 'score' : 'utc')) return;
    if (show && (!mode || !hasMode(mode))) {
      ws.hidden = true; $('#app').classList.remove('utc-mode', 'utc-side');
      KM.toast('Tambahkan input ' + (mode === 'score' ? 'UTC Score' : mode === 'acara' ? 'UTC Acara' : 'UTC Acara / UTC Score') + ' dulu (menu Input).', 'warn', 4500);
      KM.dialogs.addInput(mode === 'score' ? 'score' : mode === 'acara' ? 'utc' : undefined);
      return;
    }
    if (mode) { KM.settings.utcMode = mode; KM.saveSettings(); }
    const m = UI.utcMode();
    if (show) {
      const f = utcFrame(ws, m);
      if (!f && m === 'score') { KM.toast('UTC Score sedang dinyalakan… coba lagi sebentar', 'warn'); }
      Object.entries(ws._frames || {}).forEach(([k, el]) => { el.hidden = k !== m; });
    }
    ws.hidden = !show;
    ws.dataset.mode = m;
    if (show && UI.utcGripApply) UI.utcGripApply();
    const app = $('#app');
    if (LAY().on && !portraitLay()) {
      // mode Program besar (layar mendatar): panel lengkap tampil DI KOLOM SAMPING (tempat tab panel, di bawah Preview);
      // Program, transisi & daftar input tetap terlihat. Isi panel memakai susunan sempitnya (1 kolom, bisa digulir).
      if (app.classList.contains('utc-mode')) { app.classList.remove('utc-mode'); UI.applyLayout(); }
      app.classList.toggle('utc-side', show);
    } else {
      app.classList.remove('utc-side');
      const wasUtc = app.classList.contains('utc-mode');
      app.classList.toggle('utc-mode', show);
      if (wasUtc !== show && LAY().on) UI.applyLayout(); // Program besar tegak/sempit: panel lengkap memakai susunan klasik
    }
    if (show) {
      if (m === 'acara') KM.utc.ensure(); else KM.score.ensure();
      try { ws._frames[m].contentWindow.focus(); } catch (e) {}
    }
    updateUtc();
  };
  // tinggi panel lengkap: garis tarik di atas panel mengatur tinggi monitor Preview/Program (disimpan)
  (function utcGrip() {
    const g = $('#utcGrip'), ws = $('#utcWs'), app = $('#app'); if (!g) return;
    const lim = (v) => Math.round(Math.max(160, Math.min(window.innerHeight - 46 - 54 - 300, v))); // panel lengkap minimal ±300 px
    const apply = () => { const v = +(KM.settings || {}).utcMonH || 0; if (v) app.style.setProperty('--utc-mon-h', lim(v) + 'px'); else app.style.removeProperty('--utc-mon-h'); };
    UI.utcGripApply = apply; apply(); window.addEventListener('resize', apply);
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add('drag'); ws.classList.add('resizing');
      const y0 = e.clientY, h0 = parseFloat(getComputedStyle(app).getPropertyValue('--mon-h')) || $('#stage').offsetHeight - 14;
      const mv = (ev) => app.style.setProperty('--utc-mon-h', lim(h0 + ev.clientY - y0) + 'px');
      const up = () => { g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); g.classList.remove('drag'); ws.classList.remove('resizing');
        KM.settings.utcMonH = parseFloat(app.style.getPropertyValue('--utc-mon-h')) || 0; KM.saveSettings(); window.dispatchEvent(new Event('resize')); };
      g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    });
    g.addEventListener('dblclick', () => { KM.settings.utcMonH = 0; KM.saveSettings(); apply(); window.dispatchEvent(new Event('resize')); });
  })();
  // ---------- panel samping: tab muncul hanya bila inputnya ada ----------
  const SIDE = { utc: 'acara', score: 'score', klmcam: 'phone' };
  UI.sideTab = (type) => SIDE[type];
  UI.openSide = (type) => { const t = SIDE[type]; if (t) { syncDockTabs(); UI.dockTab(t); } };
  function syncDockTabs() {
    const has = { acara: KM.utc.has(), score: KM.score.has(), phone: S.inputs.some((i) => i.type === 'klmcam') };
    $$('.dtabs button.dyn').forEach((b) => { b.hidden = !has[b.dataset.tab]; });
    const bu = $('#bb-utc'), bs = $('#bb-score');
    if (bu) bu.hidden = !has.acara;
    if (bs) bs.hidden = !has.score;
    if (has.score) setTimeout(() => UI.prepScorePanel(), Math.max(0, 6000 - performance.now())); // disiapkan setelah aplikasi selesai dibuka
    if (UI.currentTab && has[UI.currentTab] === false) UI.dockTab('audio');
    const ws = $('#utcWs');
    if (!ws.hidden && !hasMode(ws.dataset.mode)) UI.utcPanel(false);
  }
  UI.syncDockTabs = syncDockTabs;
  let lastPv = null;
  KM.on('change', (w) => {
    if (w === 'inputs' || w === 'input') syncDockTabs();
    if (w === 'preview' && S.previewId !== lastPv) { // input UTC/KLMCAM dipilih → panel sampingnya dibuka
      lastPv = S.previewId; const pv = KM.getInput(S.previewId);
      if (pv && SIDE[pv.type] && UI.currentTab !== SIDE[pv.type]) UI.dockTab(SIDE[pv.type]);
    }
  });
  function updateScore() {
    const on = KM.score.onAir();
    ['#bb-score', '#ws-score-air'].forEach((s) => { const b = $(s); if (b) b.classList.toggle('on', on); });
    const l = $('#scoreLive'), st = KM.score.status;
    if (l) {
      if (!st || !st.port) l.textContent = 'Menyalakan scoreboard…';
      else {
        const ip = (KM._appInfo && KM._appInfo.ips && KM._appInfo.ips[0]) || '';
        const c = st.clients || {};
        l.innerHTML = 'Port <b>' + st.port + '</b> • panel ' + (c.control ? '<b>siap</b>' : 'memuat…') + (c.overlay ? ' • overlay ' + c.overlay : '') + (c.hp ? ' • HP ' + c.hp : '') +
          (ip ? ' • HP: <b>http://' + KM.esc(typeof ip === 'string' ? ip : ip.address) + ':' + st.port + '/hp</b>' : '') + (st.migratedFrom ? ' • data lama dipindahkan' : '');
      }
    }
    if (st && st.port && KM.score.has()) setTimeout(() => UI.prepScorePanel(), Math.max(0, 6000 - performance.now()));
  }
  KM.on('change', (w) => { if (w === 'score') updateScore(); });
  function updateUtc() {
    const on = KM.utc.onAir();
    updateScore();
    ['#bb-utc', '#ws-utc-air'].forEach((s) => { const b = $(s); if (b) b.classList.toggle('on', on); });
    const l = $('#utcLive'); if (l) l.innerHTML = KM.utc.liveInfo();
    const ev = $('#utcEvent'), st = KM.utc.status;
    if (ev && st && st.events) {
      const sig = st.events.map((e) => e.id).join();
      if (ev._sig !== sig) { ev._sig = sig; ev.replaceChildren(...st.events.map((e) => h('option', { value: e.id }, e.n))); ev.onchange = () => KM.utc.cmd('event', '', { name: ev.value }); }
      if (document.activeElement !== ev) ev.value = st.eventType;
    }
  }
  KM.on('change', (w) => { if (w === 'utc') updateUtc(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && ACT[b.dataset.act]) { e.preventDefault(); ACT[b.dataset.act](); b.closest('.dd') && b.closest('.dd').classList.remove('open'); }
    const ov = e.target.closest('[data-ov]');
    if (ov) {
      const n = +ov.dataset.ov, ch = S.overlays[n];
      KM.engine.overlay(n, (ch.phase === 'in' || ch.phase === 'on') ? null : S.previewId, (ch.phase === 'in' || ch.phase === 'on') ? 'out' : 'in');
    }
  });

  // ---------- slot transisi ----------
  function renderTransSlots() {
    const box = $('#tslots'); box.innerHTML = '';
    KM.settings.transitions.forEach((t, i) => {
      const sel = h('select', { title: 'Ganti efek transisi ' + (i + 1), onchange: () => { t.type = sel.value; KM.saveSettings(); renderTransSlots(); } },
        Object.entries(KM.engine.TRANSITIONS).filter(([k]) => k !== 'cut' && !k.startsWith('stinger')).map(([k, v]) => h('option', { value: k, selected: k === t.type }, v)));
      const dur = h('input', { type: 'number', value: t.dur, min: 50, max: 10000, step: 50, title: 'Durasi transisi (milidetik)', onchange: () => { t.dur = +dur.value || 500; KM.saveSettings(); } });
      box.appendChild(h('div.tslot',
        h('button.tb', { title: 'Transisi ' + (i + 1) + (i === 0 ? ' (Enter)' : ''), onclick: () => KM.engine.transition(t.type, t.dur) }, h('span', KM.engine.TRANSITIONS[t.type] || t.type), i === 0 ? h('span.k', '↵') : null),
        h('div.row', sel, dur)));
    });
  }
  UI.renderTransSlots = renderTransSlots;

  // ---------- kartu input ----------
  function typeIcon(inp) { const ic = KM.inputTypes[inp.type].icon, n = KI.leading(ic); return n ? KI.el(n) : ic; }
  function cardButtons(inp) {
    const n = KM.inputNum(inp);
    const btn = (lbl, title, fn, cls) => h('button.cb' + (cls ? '.' + cls.replace(/\s+/g, '.') : ''), { title, onclick: (e) => { e.stopPropagation(); fn(e); } }, typeof lbl === 'string' && KI.names.includes(lbl) ? KI.el(lbl) : lbl);
    const top = [
      btn('x', 'Hapus input', async () => { if (await UI.confirm('Hapus input ' + n + ' "' + inp.title + '"?', 'Hapus')) KM.inputs.remove(inp); }, 'del'),
      btn([KI.el('play'), 'Quick'], 'Quick Play ke Program (transisi tanpa menukar)', () => KM.engine.quickPlay(inp.id), 'grow'),
      btn('CUT', 'Cut langsung ke Program', () => KM.engine.cut(inp.id), 'grow red'),
      btn('settings', 'Pengaturan input', () => KM.dialogs.inputSettings(inp))
    ];
    const els = [];
    // baris kendali video: putar ulang • play/pause • stop • loop • waktu (garis waktu bisa diseret ada di bawah gambar)
    let tp = null;
    if (KM.inputs.isPlayable(inp)) {
      const playing = KM.inputs.isPlaying(inp);
      tp = h('div.cbrow.tp',
        btn('skip-back', 'Putar ulang dari awal', () => { KM.inputs.replay(inp); UI.updateCards(); }, 'tpb'),
        btn(playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', () => { playing ? KM.inputs.pause(inp) : KM.inputs.play(inp); UI.updateCards(); }, 'tpb.play' + (playing ? '.on' : '')),
        btn('stop', 'Stop — berhenti & kembali ke awal', () => { KM.inputs.stop(inp); UI.updateCards(); }, 'tpb'),
        btn('repeat', inp.loop ? 'Loop aktif (klik untuk mematikan)' : 'Loop (ulang terus)', () => { KM.inputs.setLoop(inp, !inp.loop); UI.updateCards(); }, 'tpb.loop' + (inp.loop ? '.on' : '')));
    }
    for (let k = 0; k < 4; k++) {
      const ch = S.overlays[k];
      const on = ch.inputId === inp.id && ch.phase !== 'off';
      els.push(btn(String(k + 1), 'Overlay ' + (k + 1) + (on ? ' (aktif — klik untuk mematikan)' : ''), () => KM.engine.overlay(k, inp.id, 'toggle'), 'ov.o' + k + (on ? '.on' : '')));
    }
    if (KM.inputs.hasAudio(inp)) els.push(btn(inp.audio.mute ? 'volume-x' : 'volume', inp.audio.mute ? 'Audio mati (klik untuk nyalakan)' : 'Audio aktif (klik untuk mute)', () => KM.audio.set(inp, 'mute', null), 'aud' + (inp.audio.mute ? '' : '.on')));
    return [h('div.cbrow', top), tp, h('div.cbrow', els)].filter(Boolean);
  }
  const fmtT = (s, long) => { s = Math.max(0, s || 0); const hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = Math.floor(s % 60); return (hh || long ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0'); };
  UI.fmtTime = fmtT;
  /** garis waktu di bawah gambar kartu: klik / seret untuk pindah posisi, arahkan untuk melihat waktunya */
  function timeline(inp, card) {
    const fill = h('div.pbar'), rng = h('div.trng'), knob = h('i.tknob'), tip = h('span.ttip');
    const tl = h('div.tline', { title: '', draggable: false }, rng, fill, knob, tip);
    card._tpt = h('span.tpt', { title: 'Posisi / durasi (merah: sisa waktu)' }); // waktu di pojok kanan bawah gambar
    const frac = (ev) => { const r = tl.getBoundingClientRect(); return r.width ? KM.clamp((ev.clientX - r.left) / r.width, 0, 1) : 0; };
    const showTip = (f) => { const p = KM.inputs.pos(inp); if (!p) { tip.style.display = 'none'; return; } tip.style.display = 'block'; tip.textContent = fmtT(f * p.d, p.d >= 3600); tip.style.left = (f * 100) + '%'; };
    let was = false, last = 0, pend = null;
    const seekTo = (f) => {
      const p = KM.inputs.pos(inp); if (!p) return;
      card._pv = -1; fill.style.transform = 'scaleX(' + f + ')'; knob.style.left = (f * 100) + '%'; // langsung terlihat, tidak menunggu video
      pend = f * p.d; const now = performance.now();
      if (now - last > 45) { last = now; KM.inputs.seek(inp, pend); pend = null; } // seek dibatasi ±22×/detik saat diseret
    };
    tl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !KM.inputs.pos(inp)) return;
      e.preventDefault(); e.stopPropagation();
      try { tl.setPointerCapture(e.pointerId); } catch (x) {}
      card._scrub = true; tl.classList.add('drag');
      was = KM.inputs.isPlaying(inp); if (was) { const m = KM.inputs.media(inp); if (m && m.pause) m.pause(); }
      last = 0; seekTo(frac(e)); showTip(frac(e));
    });
    tl.addEventListener('pointermove', (e) => { const f = frac(e); showTip(f); if (card._scrub) seekTo(f); });
    const end = (e) => {
      if (!card._scrub) return;
      card._scrub = false; tl.classList.remove('drag');
      if (pend != null) { KM.inputs.seek(inp, pend); pend = null; }
      if (was) { const m = KM.inputs.media(inp); if (m && m.play) m.play().catch(() => {}); }
      try { tl.releasePointerCapture(e.pointerId); } catch (x) {}
      UI.updateCards();
    };
    tl.addEventListener('pointerup', end); tl.addEventListener('pointercancel', end);
    tl.addEventListener('pointerleave', () => { if (!card._scrub) tip.style.display = 'none'; });
    for (const ev of ['click', 'dblclick', 'contextmenu', 'dragstart']) tl.addEventListener(ev, (e) => { e.stopPropagation(); if (ev === 'dragstart') e.preventDefault(); });
    card._tl = tl; card._knob = knob; card._rng = rng;
    return { tl, fill };
  }

  // Kartu input dibuat SEKALI per input lalu dipakai ulang (disimpan di inp.rt.card). Menambah, menghapus, mengganti nama
  // atau mengurutkan input hanya memindah/menambal kartu yang perlu — <video> thumbnail live tidak pernah dibuat ulang,
  // jadi tidak ada kedip hitam di kartu lain.
  /** kartu input tetap 16:9 agar daftar input rapi; gambar di dalamnya dibuat muat (tidak dipotong) */
  const thumbH = () => 144;
  function buildCard(inp) {
    if (!inp.rt.thumb) { inp.rt.thumb = h('canvas'); inp.rt.thumb.width = 256; inp.rt.thumb.height = thumbH(); thumbIO && thumbIO.observe(inp.rt.thumb); }
    const num = h('span.num'), title = h('span', { ondblclick: async () => { const v = await UI.prompt('Ganti nama input', inp.title); if (v) { inp.title = v; KM.changed('inputs'); } } });
    const th = h('div.thumb', {
      onclick: (e) => { if (e.ctrlKey || (card._tile && LAY().click === 'pgm')) KM.engine.cut(inp.id); else KM.engine.setPreview(inp.id); },
      // di grid preview: klik 2× cepat = langsung ke Program; di daftar input: pengaturan input
      ondblclick: () => (card._tile ? (LAY().click === 'pgm' ? null : KM.engine.cut(inp.id)) : inp.type === 'utc' || inp.type === 'score' ? UI.utcPanel(true, inp.type === 'score' ? 'score' : 'acara') : KM.dialogs.inputSettings(inp)),
      title: 'Klik: ke Preview • Ctrl+Klik: Cut • Dobel klik: pengaturan'
    }, inp.rt.thumb, num, h('span.tly'), h('span.typ', { title: KM.inputTypes[inp.type].label }, typeIcon(inp)));
    const cset = h('button.cset', { title: 'Pengaturan input', draggable: false, onclick: (e) => { e.stopPropagation(); KM.dialogs.inputSettings(inp); } }, KI.el('settings'));
    const card = h('div.card', { draggable: true, 'data-id': inp.id }, th, h('div.ctitle', title, cset), h('div.cbtns'));
    const tlx = timeline(inp, card); th.append(card._tpt, tlx.tl);
    card._inp = inp; card._th = th; card._num = num; card._title = title; card._pbar = tlx.fill;
    card.addEventListener('contextmenu', (e) => { e.preventDefault(); UI.inputMenu(inp, e.clientX, e.clientY); });
    card.addEventListener('dragstart', (e) => { if (card._scrub) { e.preventDefault(); return; } e.dataTransfer.setData('text/klm-input', inp.id); });
    card.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/klm-input')) { e.preventDefault(); card.classList.add('drag-over'); } });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      card.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/klm-input'); if (!id) return;
      e.preventDefault(); e.stopPropagation();
      const src = KM.getInput(id); if (!src || src === inp) return;
      const arr = S.inputs; arr.splice(arr.indexOf(src), 1); arr.splice(arr.indexOf(inp), 0, src);
      if (LAY().on) { if (card._tile) { if (!src.tile && tileCount() >= UI.tileMax()) UI.tileFull(); else src.tile = 1; } else delete src.tile; } // dijatuhkan di grid ↔ daftar input = pindah tempat
      KM.changed('inputs');
    });
    return card;
  }
  /** tambal bagian kartu yang bisa berubah (nomor, judul, meter audio) tanpa menyentuh thumbnail */
  function patchCard(card, inp, idx) {
    const n = String(idx + 1);
    if (card._num.textContent !== n) card._num.textContent = n;
    if (card._title.textContent !== inp.title) { card._title.textContent = inp.title; card._title.title = inp.title; }
    card.classList.toggle('playable', KM.inputs.isPlayable(inp));
    const au = KM.inputs.hasAudio(inp);
    if (au && !card._meter) { const m = h('i'); card._meterBox = h('div.ameter', m); card._th.appendChild(card._meterBox); card._meter = m; card._mv = -1; }
    else if (!au && card._meter) { card._meterBox.remove(); card._meter = card._meterBox = null; }
  }
  function releaseCard(card) {
    const v = card._th && card._th.querySelector('video.live');
    if (v) { v.srcObject = null; v.remove(); }
  }
  UI.renderCards = function () {
    const box = $('#inputs');
    const want = [], tiles = [], big = bigLay(), maxT = UI.tileMax();
    S.inputs.forEach((inp, idx) => {
      let card = inp.rt.card;
      if (!card || card._inp !== inp) card = inp.rt.card = buildCard(inp);
      patchCard(card, inp, idx);
      // mode Program besar memakai 1 monitor Preview di kolom samping — semua input tetap di daftar input (grid kotak tidak dipakai)
      const tile = !!(TILES && big && inp.tile);
      if (tile && tiles.length >= maxT) { delete inp.tile; UI.tileFull(); }
      if (card._tile !== tile) { card._tile = tile; card._sbox = null; card.classList.toggle('tile', tile); setThumbRes(inp, tile ? 512 : 256); }
      (tile ? tiles : want).push(card);
    });
    placeTiles(tiles);
    const keep = new Set(want);
    [...box.children].forEach((el) => { if (!keep.has(el)) { if (el._inp) releaseCard(el); el.remove(); } });
    // urutkan dengan memindah seminimal mungkin (kartu yang sudah di tempatnya tidak disentuh)
    want.forEach((card, i) => { const at = box.children[i]; if (at !== card) box.insertBefore(card, at || null); });
    if (!S.inputs.length) box.appendChild(emptyState());
    else box.appendChild(box._add || (box._add = h('div.card.add', { onclick: () => KM.dialogs.addInput(), title: 'Tambah input (Ctrl+I)' }, KI.el('plus'), 'Tambah Input')));
    const c = $('#inCount'); if (c) c.textContent = want.length + (tiles.length ? ' (+' + tiles.length + ' di grid)' : '');
    UI.syncLiveThumbs();
    UI.updateCards();
  };

  function emptyState() {
    const q = (type, icon, name, sub) => {
      const lock = KM.license && KM.license.locked(type);
      return h('button' + (lock ? '.locked' : ''), { onclick: () => (lock ? KM.license.require(type) : KM.dialogs.addInput(type)), title: lock ? 'Memerlukan lisensi KLM' : '' }, KI.el(icon), name, h('span', sub), lock ? h('i.lic-lock', '🔒') : null);
    };
    return h('div.empty',
      KI.el('logo'), h('h2', 'Mulai produksi Anda'),
      h('p', 'Tambahkan sumber gambar: kamera, kamera HP (KLMCAM), video, foto, layar, atau grafis acara. Klik sumber di Preview, lalu CUT atau transisi ke Program.'),
      h('div.qadd',
        q('camera', 'camera', 'Kamera', 'Webcam / capture'),
        q('klmcam', 'phone', 'KLMCAM', 'Kamera HP'),
        q('video', 'film', 'Video', 'MP4, MOV, MKV'),
        q('image', 'image', 'Gambar', 'Foto / logo'),
        q('screen', 'monitor', 'Layar', 'Desktop / jendela'),
        q('utc', 'clapper', 'UTC Acara', 'Grafis acara'),
        q('score', 'trophy', 'UTC Score', 'Scoreboard olahraga')),
      h('div.row', { style: { marginTop: '14px', justifyContent: 'center' } },
        h('button.btn', { onclick: () => KM.dialogs.addInput() }, KI.el('grid'), 'Semua jenis input'),
        h('button.btn', { onclick: () => UI.openProject() }, KI.el('folder-open'), 'Buka preset'),
        h('button.btn', { onclick: () => UI.restoreAutosave(true) }, KI.el('rotate-ccw'), 'Pulihkan sesi terakhir')));
  }

  // tampilan live mulus untuk kamera/KLMCAM/layar di kartu input (memakai stream yang sama, tanpa decode ulang)
  // thumbnail LIVE: kamera, KLMCAM, layar, dan video yang sedang diputar ditampilkan sebagai <video> kecil
  // yang digambar langsung oleh compositor GPU (frame rate asli, tidak ikut beban thread utama) → tidak patah-patah
  function keepFrame(inp, v) { // salin frame terakhir video ke kanvas → saat video dilepas/diganti tidak ada lompatan/hitam
    const cv = inp.rt.thumb;
    if (!cv || !v || v.readyState < 2 || !v.videoWidth) return;
    try { const c = cv.getContext('2d'); c.drawImage(v, 0, 0, cv.width, cv.height); inp.rt.thumbAt = KM.now(); } catch (e) {}
  }
  function showOnFrame(v) {
    v.classList.remove('on');
    const on = () => v.classList.add('on');
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(on); else v.addEventListener('playing', on, { once: true });
  }
  function syncLiveThumb(card) {
    const inp = card._inp; if (!inp) return;
    const th = card._th || (card._th = card.querySelector('.thumb')); if (!th) return;
    let v = card._live;
    // kartu digambar mesin native → <video> live tidak diperlukan (hemat dekode & komposit)
    const st = KM.nengine && KM.nengine.cardOn && KM.nengine.cardOn(inp) ? null : KM.engine.liveStream(inp);
    const trk = st && st.getVideoTracks().find((t) => t.readyState === 'live');
    if (!trk) { if (v) { keepFrame(inp, v); v.srcObject = null; v.remove(); card._live = null; } return; }
    if (!v) { v = card._live = document.createElement('video'); v.className = 'live'; v.muted = true; v.playsInline = true; v.autoplay = true; v.disablePictureInPicture = true; th.insertBefore(v, th.firstChild.nextSibling); }
    if (v._trk !== trk) { if (v._trk) keepFrame(inp, v); v._trk = trk; showOnFrame(v); v.srcObject = new MediaStream([trk]); v.play().catch(() => {}); }
    else if (v.paused) v.play().catch(() => {});
    const tf = inp.opts && inp.opts.mirror ? 'scaleX(-1)' : '';
    if (v.style.transform !== tf) v.style.transform = tf;
  }
  UI.syncLiveThumbs = () => KM.$$(CARD_SEL).forEach(syncLiveThumb);

  // ---------- monitor Preview / Program: sumber live tampil langsung dari stream-nya ----------
  // Kamera, KLMCAM, capture, layar, tamu, video yang diputar: bila tampil "murni" (tanpa efek, crop, zoom, layer, transisi,
  // overlay, grafis UTC), monitor menampilkan stream-nya langsung (dipresentasikan peramban per frame kamera = semulus aslinya).
  // Kanvas Preview/Program tetap digambar di bawahnya (rekam, stream, NDI, thumbnail tetap memakai kanvas).
  // tanpa akselerasi GPU (render perangkat lunak) video tambahan justru memberatkan → monitor tetap memakai kanvas
  const softGpu = (() => {
    try {
      const c = document.createElement('canvas'), gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info'), r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
      const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(r);
    } catch (e) { return false; }
  })();
  let monOff = softGpu, monSlow = 0;
  function pureLiveTrack(inp) {
    if (!inp || monOff || KM.settings.monLive === false) return null;
    const T = KM.inputTypes[inp.type]; if (!T || T.noVideo || inp.type === 'virtualset') return null;
    if (KM.fx && KM.fx.needs(inp)) return null;
    if ((inp.layers || []).some((l) => l && l.on && l.inputId)) return null;
    const p = inp.pos || {};
    if ((p.zoom || 1) !== 1 || p.x || p.y || p.rot || p.cropL || p.cropR || p.cropT || p.cropB) return null;
    const st = KM.engine.liveStream(inp);
    return (st && st.getVideoTracks().find((t) => t.readyState === 'live')) || null;
  }
  const FIT = { fill: 'cover', stretch: 'fill' };
  function monLive(canvasSel, inp, want) {
    const cv = $(canvasSel); if (!cv || !cv.parentElement) return;
    let v = cv._live;
    const trk = want ? pureLiveTrack(inp) : null;
    if (!trk) { if (v && v._trk) { v.classList.remove('on'); v._trk = null; v.srcObject = null; } return; }
    if (!v) {
      v = cv._live = document.createElement('video'); v.className = 'monlive'; v.muted = true; v.playsInline = true; v.autoplay = true; v.disablePictureInPicture = true;
      cv.insertAdjacentElement('afterend', v);
    }
    const fit = FIT[(inp.pos || {}).fit] || 'contain';
    if (v.style.objectFit !== fit) v.style.objectFit = fit;
    if (v._trk !== trk) { v._trk = trk; v.classList.remove('on'); v.srcObject = new MediaStream([trk]); showOnFrame(v); v.play().catch(() => {}); }
    else if (v.paused) v.play().catch(() => {});
  }
  function syncMonitors() {
    const E = KM.engine; if (!E || !E.prog) return;
    const busy = !!(S.trans || (S.ftb && S.ftb.v > 0));
    monLive('#pvw', KM.getInput(S.previewId), !E.gridActive() && !(S.previewId && S.previewId === S.programId && busy));
    monLive('#pgm', KM.getInput(S.programId), !busy && E.progClean());
  }
  UI.syncMonitors = syncMonitors;
  UI.monLiveInfo = () => ({ softGpu, off: monOff });
  // pengaman: bila fps output turun selama monitor video langsung aktif → kembali ke kanvas untuk sesi ini
  KM.on('fps', (f) => {
    const on = ['#pvw', '#pgm'].some((q) => { const c = $(q); return c && c._live && c._live._trk; });
    if (!on || monOff) { monSlow = 0; return; }
    if (f < KM.settings.fps * 0.8) { if (++monSlow >= 4) { monOff = true; syncMonitors(); console.warn('[KLM] monitor video langsung dimatikan: fps turun'); } }
    else monSlow = 0;
  });
  // dicek tiap frame (murah: hanya membandingkan), agar transisi / overlay / UTC langsung kembali ke kanvas tanpa jeda
  KM.on('frame', () => { try { syncMonitors(); } catch (e) {} });

  UI.updateCards = function () {
    KM.$$(CARD_SEL).forEach((card) => {
      const inp = card._inp; if (!inp) return;
      const tl = KM.engine.tallyOf(inp);
      card.classList.toggle('program', tl === 'program');
      card.classList.toggle('preview', tl === 'preview');
      card.classList.toggle('overlay', S.overlays.some((o) => o.inputId === inp.id && o.phase !== 'off'));
      // tombol hanya dibuat ulang bila statusnya berubah (bukan setiap ada perubahan apa pun)
      const sig = [KM.inputNum(inp), KM.inputs.isPlayable(inp) && KM.inputs.isPlaying(inp), inp.loop, KM.inputs.hasAudio(inp) && inp.audio.mute, S.overlays.map((o) => (o.inputId === inp.id && o.phase !== 'off' ? 1 : 0)).join('')].join('|');
      if (card._sig !== sig) { card._sig = sig; card.querySelector('.cbtns').replaceChildren(...cardButtons(inp)); }
      patchCard(card, inp, S.inputs.indexOf(inp)); // nomor, judul, meter audio (mis. video baru selesai dimuat → punya suara)
    });
    const pv = KM.getInput(S.previewId), pg = KM.getInput(S.programId);
    const nm = (el, inp) => { const k = inp ? KM.inputNum(inp) + '|' + inp.title : '-'; if (el._k === k) return; el._k = k; el.replaceChildren(...(inp ? [h('span.n', String(KM.inputNum(inp))), inp.title] : [h('span.muted', 'Belum ada input')])); };
    nm($('#pvwName'), pv); nm($('#pgmName'), pg);
    if (KM.engine.gridActive()) { const n = KM.engine.gridIds().length; $('#pvwName').textContent = 'Grid ' + n + ' input' + (pv ? ' • terpilih: ' + KM.inputNum(pv) + '. ' + pv.title : ''); }
    $('#pvwBox').classList.toggle('nosig', !pv); $('#pgmBox').classList.toggle('nosig', !pg);
    renderPvwTools(pv);
  };

  function renderPvwTools(pv) {
    const box = $('#pvwTools');
    const sig = pv ? pv.id + '|' + (KM.inputs.isPlayable(pv) && KM.inputs.isPlaying(pv)) : '';
    if (box._sig === sig) return; // tidak berubah → jangan bangun ulang tombol (sering dipanggil)
    box._sig = sig; box.innerHTML = '';
    if (!pv) return;
    if (KM.inputs.isPlayable(pv)) {
      box.appendChild(h('button.ic', { title: 'Mulai ulang', onclick: () => KM.inputs.restart(pv) }, KI.el('skip-back')));
      box.appendChild(h('button.ic', { title: 'Play / Pause', onclick: () => { KM.inputs.isPlaying(pv) ? KM.inputs.pause(pv) : KM.inputs.play(pv); UI.updateCards(); } }, KI.el(KM.inputs.isPlaying(pv) ? 'pause' : 'play')));
      box.appendChild(h('button.ic', { title: 'Stop — berhenti & kembali ke awal', onclick: () => { KM.inputs.stop(pv); UI.updateCards(); } }, KI.el('stop')));
      if (pv.type === 'list') box.appendChild(h('button.ic', { title: 'Item berikutnya', onclick: () => KM.inputTypes.list.next(pv) }, KI.el('skip-fwd')));
    }
    if (pv.type === 'title') {
      box.appendChild(h('button.ic', { title: 'Animasi masuk', onclick: () => KM.titles.animIn(pv) }, 'In'));
      box.appendChild(h('button.ic', { title: 'Animasi keluar', onclick: () => KM.titles.animOut(pv) }, 'Out'));
    }
    box.appendChild(h('button.ic', { title: 'Pengaturan input', onclick: () => KM.dialogs.inputSettings(pv) }, KI.el('settings')));
  }

  // ---------- TATA LETAK: Klasik  /  Program besar + grid preview ----------
  // Mode "Program besar": monitor Program dibuat sangat besar; di sampingnya (kiri/kanan) kolom berisi Preview kecil + KOTAK
  // input (grid preview). Kotak yang tidak muat di kolom samping lanjut di baris bawah Program. Input yang dipindah ke grid
  // TIDAK tampil lagi di daftar input (kartunya sendiri yang pindah — thumbnail live, tombol & garis waktu ikut).
  // Klik 1× = Preview, klik 2× cepat = langsung Program (atau mode "klik 1× = Program").
  // SATU objek tetap (KM.settings.bigLayout) — dulu tiap panggilan membuat objek baru, sehingga pilihan di menu Tata letak
  // mengubah salinan lama dan tidak pernah tersimpan / berlaku
  const LAY_DEF = { on: false, side: 'right', pvw: false, click: 'pvw', cols: 1 };
  function LAY() { const L = KM.settings.bigLayout && typeof KM.settings.bigLayout === 'object' ? KM.settings.bigLayout : (KM.settings.bigLayout = {}); for (const k in LAY_DEF) if (!(k in L)) L[k] = LAY_DEF[k]; return L; }
  UI.layout = LAY;
  function setThumbRes(inp, w) { const cv = inp.rt.thumb; if (!cv || cv.width === w) return; cv.width = w; cv.height = Math.round(w * 9 / 16); inp.rt.thumbAt = 0; }
  const portraitLay = () => window.innerWidth < 1100 || window.innerHeight > window.innerWidth;
  // mode Program besar efektif: tidak saat panel lengkap UTC terbuka (panel memakai susunan klasik di atasnya)
  const bigLay = () => !!LAY().on && !$('#app').classList.contains('utc-mode');
  const TILES = false; // grid kotak input dinonaktifkan (permintaan: "preview hanya 1") — kodenya disimpan bila diaktifkan lagi
  const wideLay = () => bigLay() && !portraitLay();
  /** grid preview maksimal 6 sel (3 baris × 2 kolom); monitor Preview kecil memakai 1 sel */
  UI.tileMax = () => 6 - (LAY().pvw ? 1 : 0);
  const tileCount = () => S.inputs.filter((i) => i.tile).length;
  let fullAt = 0;
  UI.tileFull = () => { if (Date.now() - fullAt > 3000) { fullAt = Date.now(); KM.toast('Grid preview penuh — maksimal ' + UI.tileMax() + ' input. Kembalikan salah satu ke daftar input dulu.', 'warn'); } };
  UI.setTile = (inp, on) => {
    inp = KM.getInput(inp); if (!inp) return;
    if (on && !inp.tile && LAY().on && tileCount() >= UI.tileMax()) return UI.tileFull();
    if (on) inp.tile = 1; else delete inp.tile;
    if (on && !LAY().on) { LAY().on = true; KM.saveSettings(); UI.applyLayout(); KM.toast('Tata letak "Program besar + grid preview" diaktifkan'); }
    KM.changed('inputs');
  };
  /** bagi kotak grid: sebanyak yang muat ke kolom samping, sisanya ke baris bawah */
  function placeTiles(tiles) {
    const sb = $('#tilesSide'), rb = $('#tilesRow'); if (!sb || !rb) return;
    const L = LAY(), keep = new Set(tiles);
    for (const bx of [sb, rb]) [...bx.children].forEach((el) => { if (el._inp && !keep.has(el)) el.remove(); if (!el._inp && el.classList.contains('tile-hint') && tiles.length) el.remove(); });
    if (!bigLay()) return;
    const root = document.documentElement, pv = $('#pvwBox'), pvOn = !TILES || !!L.pvw; // tanpa grid: monitor Preview selalu tampil
    // monitor Preview kecil (pilihan) = sel pertama grid; kotak-kotak input mengikutinya
    if (pvOn) { if (pv.parentElement !== sb || sb.firstChild !== pv) sb.insertBefore(pv, sb.firstChild); }
    else if (pv.parentElement !== $('#sideCol')) $('#sideCol').insertBefore(pv, sb);
    const off = pvOn ? 1 : 0, items = tiles.length + off;
    if (wideLay()) {
      // TATA LETAK LEBAR (mode Program besar, layar mendatar):
      //   kolom samping = grid preview (kotak 16:9) + tab panel (Audio, UTC, KLMCAM, …) di bawahnya, mengisi sampai bawah
      //   kolom utama   = Program besar → bilah transisi mendatar tepat di bawahnya → daftar input
      // Tinggi Program otomatis (atau sesuai tarikan bilah di bawah Program); kolom samping memakai sisa lebar.
      const gap = 8, cg = 10, ar = (KM.settings.width || 16) / (KM.settings.height || 9), k169 = 16 / 9;
      const sample = tiles.find((c) => c.isConnected && c._th && c._th.offsetWidth > 10);
      const tt = sample && sample.querySelector('.ctitle'), T = (tt ? tt.offsetHeight : 30) + 2; // tanpa kotak: kepala monitor Preview 30 px
      const app = $('#app'), avail = app.clientHeight - $('#topbar').offsetHeight - $('#bottombar').offsetHeight;
      const W = app.clientWidth - 3 * cg, transH = ($('#trans').offsetHeight || 40);
      const inpMin = avail > 900 ? 186 : avail > 700 ? 160 : 130; // 1 baris kartu input utuh
      const Hmax = avail - 10 - 12 - transH - 8 - inpMin - 6;          // atas 10 • bilah tarik 12 • jarak 8 • daftar input • bawah 6
      const sideMin = 280, sideMax = Math.round(Math.max(sideMin + 40, W * 0.4));
      const Hof = (P) => (P - 2) / ar + 42;
      const sideDef = KM.clamp(Math.round(W * 0.26), 300, 480);
      const Hauto = Math.min(Hmax, Hof(W - sideDef));
      const hi = Math.max(200, Math.min(Hmax, Hof(W - sideMin))), lo = Math.min(hi, Math.max(200, Hof(W - sideMax)));
      const H = KM.clamp(KM.settings.bigMonH || Hauto, lo, hi);
      const P = Math.min(W - sideMin, Math.floor((H - 42) * ar + 2)), sideW = KM.clamp(W - P, sideMin, sideMax);
      // grid kiri: ≤2 kotak = 1 kolom, 3–6 = 2 kolom; tab panel di bawahnya minimal dockMin px
      const cols = items <= 2 ? 1 : 2, rows = Math.max(1, Math.ceil(items / cols)), colH = avail - 18, dockMin = avail > 800 ? 260 : 210;
      const gh = (w) => rows * (w / k169 + T) + (rows - 1) * gap + 6, maxGrid = colH - dockMin - 8;
      let tw = Math.floor((sideW - 6 - (cols - 1) * gap) / cols);
      if (gh(tw) > maxGrid) tw = Math.max(90, Math.floor(((maxGrid - 6 - (rows - 1) * gap) / rows - T) * k169));
      root.style.setProperty('--scols', cols);
      root.style.setProperty('--big-auto-h', Math.round(H) + 'px');
      root.style.setProperty('--pgmw', P + 'px');
      root.style.setProperty('--sidew', Math.floor(sideW) + 'px');
      root.style.setProperty('--tilew', tw + 'px');
      ['--transw', '--big-row-h'].forEach((v) => root.style.removeProperty(v));
      UI._bigLim = { min: lo, max: hi, auto: Hauto };
    } else {
      root.style.setProperty('--scols', items > 3 ? 2 : 1);
      ['--pgmw', '--sidew', '--transw', '--tilew', '--big-row-h'].forEach((v) => root.style.removeProperty(v));
    }
    if (!tiles.length && !TILES) { rb.hidden = true; return; }
    if (!tiles.length) { if (!sb.querySelector('.tile-hint')) sb.appendChild(h('div.tile-hint', KI.el('grid'), h('b', 'Grid preview kosong'), h('span', 'Seret kartu input ke sini, atau klik kanan input → "Pindah ke grid preview".'))); rb.hidden = true; return; }
    tiles.forEach((card, i) => { const at = i + off; if (card.parentElement !== sb || sb.children[at] !== card) { card._sbox = null; sb.insertBefore(card, sb.children[at] || null); } });
    rb.hidden = true;
  }
  let tileRaf = 0;
  UI.relayoutTiles = () => { if (tileRaf || !LAY().on) return; tileRaf = requestAnimationFrame(() => { tileRaf = 0; UI.renderCards(); }); };
  UI.applyLayout = function () {
    const L = LAY(), app = $('#app'), stage = $('#stage'), side = $('#sideCol'), pv = $('#pvwBox'), dock = $('#dock'); if (!side || !pv) return;
    const big = bigLay(), wide = wideLay();
    app.classList.toggle('lay-big', big); app.classList.toggle('lay-left', big && L.side === 'left'); app.classList.toggle('lay-nopvw', TILES && big && !L.pvw);
    app.classList.toggle('lay-wide', wide);
    side.hidden = !big; $('#bigGrip').hidden = !wide;
    if (big) { if (!side.contains(pv)) side.insertBefore(pv, side.firstChild); }
    else { if (pv.parentElement !== stage) stage.insertBefore(pv, $('#trans')); $('#tilesRow').hidden = true; }
    // tab panel (Audio, UTC, KLMCAM, …) & panel lengkap UTC: di kolom samping di bawah Preview (tata letak lebar) / tempat semula
    const ws = $('#utcWs');
    if (wide) { if (dock.parentElement !== side) side.appendChild(dock); if (ws.parentElement !== side) side.appendChild(ws); }
    else {
      if (dock.parentElement !== $('#lower')) $('#lower').appendChild(dock);
      if (ws.parentElement !== app) app.insertBefore(ws, $('#bottombar'));
      if (app.classList.contains('utc-side')) { app.classList.remove('utc-side'); if (!ws.hidden) { app.classList.add('utc-mode'); return UI.applyLayout(); } } // jendela jadi sempit saat panel terbuka
    }
    gripApply();
    renderLayMenu();
    if (UI.renderGridBar) { UI.renderGridBar(); KM.changed('preview'); } // grid di monitor Preview tidak dipakai di mode Program besar
    UI.renderCards(); UI.fitStage();
    setTimeout(() => { UI.relayoutTiles(); KM.emit('resized'); }, 60);
  };
  function renderLayMenu() {
    const m = $('#layMenu'); if (!m) return;
    const L = LAY(), set = (o) => { Object.assign(L, o); KM.saveSettings(); UI.applyLayout(); };
    const it = (on, label, fn, sub) => h('button' + (on ? '.on' : ''), { onclick: fn }, h('span.ck', on ? '●' : '○'), h('span', label, sub ? h('small', sub) : null));
    m.replaceChildren(
      h('div.ddh', 'Tata letak'),
      it(!L.on, 'Klasik — Preview | Program', () => set({ on: false })),
      it(L.on && L.side === 'right', 'Program besar + Preview di kanan', () => set({ on: true, side: 'right' })),
      it(L.on && L.side === 'left', 'Program besar + Preview di kiri', () => set({ on: true, side: 'left' })),
      TILES ? h('hr') : null, TILES ? h('div.ddh', 'Grid preview') : null,
      ...(TILES ? [
      it(L.click === 'pvw', 'Klik 1× = Preview, klik 2× = Program', () => set({ click: 'pvw' })),
      it(L.click === 'pgm', 'Klik 1× = langsung Program (Cut)', () => set({ click: 'pgm' })),
      it(L.pvw, 'Monitor Preview kecil di grid (memakai 1 kotak)', () => set({ pvw: !L.pvw })),
      h('div.ddh', 'Maks. 6 kotak: ≤2 = 1 kolom, 3–6 = 2 kolom'),
      h('hr'),
      h('button', { onclick: () => { let n = tileCount(); S.inputs.forEach((i) => { if (!i.tile && n < UI.tileMax()) { i.tile = 1; n++; } }); if (!L.on) set({ on: true }); KM.changed('inputs'); } }, h('span.ck', '⊞'), h('span', 'Isi grid dengan input pertama (maks. ' + UI.tileMax() + ')')),
      h('button', { onclick: () => { S.inputs.forEach((i) => { delete i.tile; }); KM.changed('inputs'); } }, h('span.ck', '↩'), h('span', 'Kembalikan semua ke daftar input'))] : []));
  }
  // tinggi Program di mode besar bisa ditarik (garis di bawah Program); klik 2× = bawaan
  // (tinggi dihitung di placeTiles bersama grid & transisi — variabel lama --big-mon-h tidak dipakai lagi)
  function gripApply() { document.documentElement.style.removeProperty('--big-mon-h'); }
  function initLayout() {
    const g = $('#bigGrip');
    if (g) {
      let y0 = 0, x0 = 0, h0 = 0, on = false;
      g.addEventListener('pointerdown', (e) => { on = true; y0 = e.clientY; x0 = e.clientX; h0 = $('#pgmBox').offsetHeight; g.setPointerCapture(e.pointerId); g.classList.add('drag'); e.preventDefault(); });
      g.addEventListener('pointermove', (e) => {
        if (!on) return;
        // tarik ke bawah / ke arah grid = Program membesar; ke atas = mengecil
        const ar = (KM.settings.width || 16) / (KM.settings.height || 9), dir = LAY().side === 'left' ? -1 : 1; // tarik ke arah grid / ke bawah = Program membesar
        const dy = e.clientY - y0, dx = (e.clientX - x0) * dir / ar, d = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        const lim = UI._bigLim || { min: 240, max: 2000 };
        KM.settings.bigMonH = Math.round(KM.clamp(h0 + d, lim.min, lim.max));
        UI.relayoutTiles(); UI.fitStage();
      });
      const end = () => { if (!on) return; on = false; g.classList.remove('drag'); KM.saveSettings(); KM.emit('resized'); };
      g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
      g.addEventListener('dblclick', () => { delete KM.settings.bigMonH; KM.saveSettings(); UI.fitStage(); UI.relayoutTiles(); KM.emit('resized'); });
    }
    // seret kartu ke grid / kembali ke daftar input
    const drop = (el, tile) => {
      if (!el || !TILES) return; // grid kotak tidak dipakai → seret kartu hanya untuk mengurutkan daftar input
      const inDock = (e) => !!(e.target.closest && e.target.closest('#dock')); // tab panel ikut di kolom samping → bukan sasaran seret
      el.addEventListener('dragover', (e) => { if (LAY().on && !inDock(e) && e.dataTransfer.types.includes('text/klm-input')) { e.preventDefault(); el.classList.add('drop-on'); } });
      el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop-on'); });
      el.addEventListener('drop', (e) => {
        el.classList.remove('drop-on'); const id = e.dataTransfer.getData('text/klm-input'); if (!id || !LAY().on || inDock(e)) return;
        e.preventDefault(); const inp = KM.getInput(id); if (!inp) return;
        if (tile && !inp.tile && tileCount() >= UI.tileMax()) return UI.tileFull();
        if (tile) inp.tile = 1; else delete inp.tile; KM.changed('inputs');
      });
    };
    drop($('#sideCol'), true); drop($('#tilesRow'), true); drop($('#inputs'), false);
    window.addEventListener('resize', () => { gripApply(); if ($('#app').classList.contains('lay-wide') !== wideLay()) UI.applyLayout(); else UI.relayoutTiles(); });
    // tinggi bilah transisi berubah (lipat 2 baris di jendela sempit) → ukuran Program dihitung ulang
    if (window.ResizeObserver) { let th = 0; new ResizeObserver(() => { const t = $('#trans').offsetHeight; if (t !== th) { th = t; if (wideLay()) UI.relayoutTiles(); } }).observe($('#trans')); }
    KM.on('resized', () => UI.relayoutTiles());
    UI.applyLayout();
  }
  UI.initLayout = initLayout;
  // bilah bawah yang tidak muat bisa digeser dengan roda mouse (mode Program besar: bilah hanya selebar daftar input)
  const bbWheel = () => { const bb = $('#bottombar'); if (bb) bb.addEventListener('wheel', (e) => { if (bb.scrollWidth > bb.clientWidth + 2 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { bb.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bbWheel); else bbWheel();

  // ---------- Preview grid ----------
  const grid = () => (KM.settings.pvGrid = KM.settings.pvGrid || { on: false, ids: [] });
  UI.gridAdd = (id, on) => { const g = grid(); const has = g.ids.includes(id); if (on == null ? !has : on) { if (!has) g.ids.push(id); } else g.ids = g.ids.filter((x) => x !== id); KM.saveSettings(); renderGridBar(); };
  UI.setGrid = (on) => { const g = grid(); g.on = on == null ? !g.on : !!on; if (g.on && !g.ids.length) g.ids = S.inputs.slice(0, 9).map((i) => i.id); KM.engine.pvZoom = null; KM.saveSettings(); renderGridBar(); KM.changed('preview'); };
  function gridPicker(btn) {
    const g = grid(), r = btn.getBoundingClientRect();
    UI.ctxMenu(r.left, r.bottom + 4, [
      ...S.inputs.map((inp) => ({ label: (g.ids.includes(inp.id) ? '☑ ' : '☐ ') + KM.inputNum(inp) + '. ' + inp.title, fn: () => { UI.gridAdd(inp.id); setTimeout(() => gridPicker(btn), 0); } })),
      '-',
      { label: '＋ Semua input', fn: () => { g.ids = S.inputs.map((i) => i.id); KM.saveSettings(); renderGridBar(); } },
      { label: '✕ Kosongkan grid', fn: () => { g.ids = []; KM.saveSettings(); renderGridBar(); } }
    ]);
  }
  function renderGridBar() {
    const box = $('#pvwGrid'); if (!box) return;
    if (KM.engine) KM.engine.dirtyAt = KM.now(); // isi grid berubah → Preview digambar ulang
    const g = grid(), on = !!g.on, n = KM.engine.gridIds().length;
    box.replaceChildren(
      h('button.ic' + (on ? '.on' : ''), { title: on ? 'Matikan grid (kembali ke 1 input)' : 'Grid: tampilkan banyak input di Preview', onclick: () => UI.setGrid() }, KI.el('grid')),
      on ? h('button.ic.txt', { title: 'Pilih input yang tampil di grid', onclick: (e) => gridPicker(e.currentTarget) }, KI.el('plus'), 'Input' + (n ? ' (' + n + ')' : '')) : null);
    $('#pvzBack').hidden = !(on && KM.engine.pvZoom);
    $('#pvwBox').classList.toggle('gridmode', on && !KM.engine.pvZoom);
    UI.fitStage();
  }
  UI.renderGridBar = renderGridBar;

  // ---------- ukuran monitor Preview / Program ----------
  // Bingkai monitor mengikuti RASIO output (variabel --ar di CSS): lebarnya menyesuaikan panel dan tinggi stage (--mon-h),
  // kanvasnya mengisi bingkai tepat → tidak ada ruang kosong hitam. Kanvas Program tetap resolusi output (tidak diubah).
  // Preview memakai resolusi = ukuran tampilnya (tidak lebih) → beban render mengecil di layar kecil / laptop lemah.
  let fitRaf = 0;
  function fitNow() {
    fitRaf = 0;
    const ow = KM.settings.width || 1920, oh = KM.settings.height || 1080, ar = ow / oh;
    document.documentElement.style.setProperty('--ar', ar.toFixed(5));
    const pv = $('#pvw'); if (!pv || !KM.engine.setPreviewSize) return;
    const W = pv.clientWidth; if (W < 20) return;
    const st = KM.settings, grid = !!(KM.engine.gridActive && KM.engine.gridActive());
    let pw;
    if (grid) pw = Math.min(Math.round(W * Math.min(2, window.devicePixelRatio || 1)), 1600); // grid: kotak-kotak memakai seluruh bingkai
    // Preview = SELALU resolusi output penuh (juga di mode Hemat / performa otomatis), jalur gambar sama persis dengan
    // Program → setajam Program. (Dulu mode ringan memakai ukuran tampil CSS tanpa DPR → Preview lebih buram.)
    else pw = ow;
    if (st.perfLite && grid) pw = Math.round(pw * 0.75);
    KM.engine.setPreviewSize(Math.round(pw), Math.round(pw / ar));
  }
  UI.fitStage = () => { if (!fitRaf) fitRaf = requestAnimationFrame(fitNow); };
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => UI.fitStage());
    const watch = () => { ['#pgm', '#pvw'].forEach((s) => { const c = $(s); if (c && c.parentElement) ro.observe(c.parentElement); }); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
  }
  window.addEventListener('resize', () => UI.fitStage());
  KM.on('resized', () => UI.fitStage());
  KM.on('change', (w) => { if (w === 'preview') UI.fitStage(); });
  function pvPos(e) { const cv = $('#pvw'), r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; }
  function initPvGrid() {
    const cv = $('#pvw');
    cv.addEventListener('click', (e) => {
      if (!KM.engine.gridActive()) return;
      const id = KM.engine.gridHit(...pvPos(e)); if (!id) return;
      if (e.ctrlKey) KM.engine.cut(id); else KM.engine.setPreview(id);
    });
    cv.addEventListener('dblclick', (e) => {
      const g = grid(); if (!g.on) return;
      if (KM.engine.pvZoom) { KM.engine.pvZoom = null; renderGridBar(); KM.changed('preview'); return; }
      const id = KM.engine.gridHit(...pvPos(e)); if (!id) return;
      KM.engine.setPreview(id); KM.engine.pvZoom = id; renderGridBar(); KM.changed('preview');
    });
    $('#pvzBack').addEventListener('click', () => { KM.engine.pvZoom = null; renderGridBar(); KM.changed('preview'); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && KM.engine.pvZoom && !document.querySelector('.modal')) { KM.engine.pvZoom = null; renderGridBar(); KM.changed('preview'); } });
    KM.on('change', (w) => { if (w === 'inputs') renderGridBar(); });
    renderGridBar();
  }
  UI.initPvGrid = initPvGrid;

  UI.inputMenu = function (inp, x, y) {
    UI.ctxMenu(x, y, [
      SIDE[inp.type] ? { label: '🎛 Panel samping (tombol cepat)', fn: () => UI.openSide(inp.type) } : null,
      inp.type === 'utc' || inp.type === 'score' ? { label: '🖥 Panel lengkap (atur, edit, simpan)', fn: () => UI.utcPanel(true, inp.type === 'score' ? 'score' : 'acara') } : null,
      { label: '⚙ Pengaturan…', fn: () => KM.dialogs.inputSettings(inp) },
      { label: '✎ Ganti nama…', fn: async () => { const v = await UI.prompt('Ganti nama input', inp.title); if (v) { inp.title = v; KM.changed('inputs'); } } },
      { label: '⧉ Duplikat', fn: () => KM.inputs.duplicate(inp) },
      '-',
      { label: '👁 Ke Preview', fn: () => KM.engine.setPreview(inp.id) },
      LAY().on ? null : { label: (KM.engine.gridIds().includes(inp.id) ? '⊟ Keluarkan dari' : '⊞ Tambah ke') + ' grid di monitor Preview', fn: () => { UI.gridAdd(inp.id); if (!grid().on) UI.setGrid(true); } },
      TILES ? { label: inp.tile && LAY().on ? '↩ Kembalikan ke daftar input' : '▦ Pindah ke grid preview (samping Program)', fn: () => UI.setTile(inp, !(inp.tile && LAY().on)) } : null,
      { label: '✂ Cut ke Program', fn: () => KM.engine.cut(inp.id) },
      { label: '📃 Tambah ke Playlist', fn: () => { KM.playlist.add(inp.id, KM.inputs.isPlayable(inp) ? 0 : 10); KM.toast('Ditambahkan ke playlist'); } },
      { label: '✨ Jadikan Stinger 1', fn: () => { KM.settings.stingers[0].inputId = inp.id; KM.saveSettings(); KM.toast('Stinger 1 = ' + inp.title); } },
      { label: '✨ Jadikan Stinger 2', fn: () => { KM.settings.stingers[1].inputId = inp.id; KM.saveSettings(); KM.toast('Stinger 2 = ' + inp.title); } },
      { label: '📸 Snapshot input', fn: () => KM.rec.snapshot(inp.id) },
      '-',
      { label: '◀ Geser kiri', fn: () => KM.inputs.move(inp, -1) },
      { label: '▶ Geser kanan', fn: () => KM.inputs.move(inp, 1) },
      { label: '🗑 Hapus', fn: async () => { if (await UI.confirm('Hapus "' + inp.title + '"?', 'Hapus')) KM.inputs.remove(inp); } }
    ]);
  };

  // ---------- meter mini & progress di kartu (ringan) ----------
  function tickCards() {
    KM.$$(CARD_SEL).forEach((card) => {
      const inp = card._inp; if (!inp) return;
      const st = KM.audio.strips.get(inp.id);
      // transform saja (tanpa hitung ulang tata letak) → daftar input tetap mulus
      if (st && card._meter) { const m = KM.audio.readMeter(st.meter); const db = KM.audio.toDb(Math.max(m.peakL, m.peakR)); const v = Math.round(KM.clamp((db + 60) / 60, 0, 1) * 100) / 100; if (card._mv !== v) { card._mv = v; card._meter.style.transform = 'scaleY(' + v + ')'; } }
      const pb = card._pbar; if (!pb) return;
      const p = KM.inputs.isPlayable(inp) ? KM.inputs.pos(inp) : null;
      if (!p) { if (card._pv !== 0) { card._pv = 0; pb.style.transform = 'scaleX(0)'; } return; }
      if (!card._scrub) {
        const v = Math.round(p.t / p.d * 1000) / 1000;
        if (card._pv !== v) { card._pv = v; pb.style.transform = 'scaleX(' + v + ')'; if (card._knob) card._knob.style.left = (v * 100) + '%'; }
      }
      // rentang Mark In/Out (bagian di luar rentang digelapkan)
      const rs = p.a + '|' + p.b + '|' + p.d;
      if (card._rngS !== rs && card._rng) { card._rngS = rs; const on = p.a > 0.05 || p.b < p.d - 0.05; card._rng.style.display = on ? '' : 'none'; card._rng.style.left = (p.a / p.d * 100) + '%'; card._rng.style.width = ((p.b - p.a) / p.d * 100) + '%'; }
      // waktu: posisi / durasi; 10 detik terakhir (tanpa loop) ditandai merah dengan sisa waktu
      const tt = card._tpt;
      if (tt) {
        const long = p.d >= 3600, left = p.b - p.t, warn = KM.inputs.isPlaying(inp) && !inp.loop && left >= 0 && left < Math.min(10, (p.b - p.a) / 3);
        const s = warn ? '-' + fmtT(left, long) + ' / ' + fmtT(p.b - p.a, long) : fmtT(p.t - p.a, long) + ' / ' + fmtT(p.b - p.a, long);
        if (tt._s !== s) { tt._s = s; tt.textContent = s; tt.classList.toggle('warn', warn); }
      }
    });
  }

  // ---------- bottom bar & status ----------
  function updateBars() {
    $('#bb-rec').classList.toggle('on', S.recording);
    $('#bb-stream').classList.toggle('on', S.streaming);
    $('#bb-ext').classList.toggle('on', S.externalOn);
    $('#bb-mc').classList.toggle('on', S.multicorder);
    $('#bb-pl').classList.toggle('on', KM.playlist.running);
    $('#bb-rp').classList.toggle('on', KM.replay.enabled);
    S.overlays.forEach((o, i) => $('#bb-ov' + i).classList.toggle('on', o.phase !== 'off'));
    $('#ftbBtn').classList.toggle('on', S.ftb.on);
    $('#st-res').innerHTML = KI.svg('monitor') + KM.settings.width + '×' + KM.settings.height + '<b>' + KM.settings.fps + 'p</b>';
    $('#st-perf').textContent = KM.perf.label();
    $('#bb-ndi').classList.toggle('on', !!S.ndiOut);
    const bs = $('#bb-srt'); bs.classList.toggle('on', !!S.srt && KM.rec.srtStatus === 'live'); bs.classList.toggle('wait', !!S.srt && KM.rec.srtStatus !== 'live');
    updateUtc();
  }
  const setHTML = (el, v) => { if (el._v !== v) { el._v = v; el.innerHTML = v; } };
  function tickStatus() {
    const d = new Date();
    $('#st-clock').textContent = KM.pad(d.getHours()) + ':' + KM.pad(d.getMinutes()) + ':' + KM.pad(d.getSeconds());
    setHTML($('#st-fps'), KM.engine.quiet ? KI.svg('leaf') + '<b>' + KM.settings.fps + '</b> fps · diam' : KI.svg('activity') + '<b>' + KM.engine.fps + '</b> fps');
    $('#st-fps').title = KM.engine.quiet ? 'Adegan diam: render dihemat otomatis (kembali penuh begitu ada gerakan, rekam, atau streaming)' : 'Frame per detik mixer';
    const r = $('#st-rec'); r.hidden = !S.recording; if (S.recording) setHTML(r, KI.svg('rec') + 'REC ' + KM.fmtTime(KM.rec.recTime()));
    const sr = $('#st-srt'); sr.hidden = !S.srt;
    if (S.srt) { const live = KM.rec.srtStatus === 'live', s = KM.rec.srtStats; sr.classList.toggle('wait', !live); setHTML(sr, KI.svg('cast') + 'SRT ' + (live ? KM.fmtTime(KM.rec.srtTime()) + (s ? ' · ' + s.bitrate : '') : ({ ulang: 'menyambung ulang', menunggu: 'menunggu' }[KM.rec.srtStatus] || 'menyambung'))); sr.title = KM.rec.srtMsg || 'Output SRT ke gateway TV'; }
    const l = $('#st-live'); l.hidden = !S.streaming;
    if (S.streaming) { const s = KM.rec.stats; setHTML(l, KI.svg('radio') + 'LIVE ' + KM.fmtTime(KM.rec.streamTime()) + (s ? ' · ' + s.bitrate : '')); }
    let cams = 0, rems = 0; for (const p of KM.link.peers.values()) { if (p.role === 'camera') cams++; else if (p.role === 'remote') rems++; }
    setHTML($('#st-hp'), KI.svg('camera') + '<b>' + cams + '</b>' + KI.svg('phone') + '<b>' + rems + '</b>');
    $('#st-hp').title = cams + ' KLMCAM, ' + rems + ' remote HP terhubung';
    // tombol play di kartu (status play bisa berubah sendiri)
  }

  // ---------- T-bar ----------
  function initTbar() {
    const tb = $('#tbar');
    tb.addEventListener('input', () => KM.engine.setTbar(+tb.value / 1000));
    tb.addEventListener('change', () => { if (!S.trans) tb.value = 0; });
    KM.on('change', (w) => { if (w !== 'tbar') { if (!S.trans || !S.trans.manual) tb.value = 0; } });
  }

  // ---------- shortcut keyboard ----------
  function initShortcuts() {
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
      if (document.querySelector('.modal-bg')) return;
      if (KM.script && KM.script.handleKey(e)) return;
      const k = e.key;
      if (e.ctrlKey && k.toLowerCase() === 's' && !e.shiftKey) { e.preventDefault(); return UI.saveProject(false); }
      if (e.ctrlKey && e.shiftKey && k.toLowerCase() === 's') { e.preventDefault(); return KM.rec.snapshot(); }
      if (e.ctrlKey && k.toLowerCase() === 'o') { e.preventDefault(); return UI.openProject(); }
      if (e.ctrlKey && k.toLowerCase() === 'i') { e.preventDefault(); return KM.dialogs.addInput(); }
      if (e.ctrlKey && k.toLowerCase() === 'r') { e.preventDefault(); return KM.rec.toggleRecording(); }
      if (e.ctrlKey && k.toLowerCase() === 'l') { e.preventDefault(); return KM.rec.toggleStreaming(); }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (k === 'F9') { e.preventDefault(); const ws = $('#utcWs'); return ws.hidden ? UI.utcPanel(true) : UI.utcPanel(false); }
      if (k === 'Escape' && !$('#utcWs').hidden) return UI.utcPanel(false);
      if (/^F[1-4]$/.test(k)) { e.preventDefault(); const n = +k[1] - 1, ch = S.overlays[n]; const on = ch.phase === 'in' || ch.phase === 'on'; return KM.engine.overlay(n, on ? null : S.previewId, on ? 'out' : 'in'); }
      if (/^[0-9]$/.test(e.code.replace('Digit', '')) && e.code.startsWith('Digit')) {
        const n = e.code === 'Digit0' ? 10 : +e.code.slice(5);
        const inp = S.inputs[n - 1]; if (!inp) return;
        if (e.shiftKey) KM.engine.cut(inp.id); else KM.engine.setPreview(inp.id);
        return;
      }
      if (k === ' ') { e.preventDefault(); return KM.engine.cut(); }
      if (k === 'Enter') { e.preventDefault(); const t = KM.settings.transitions[0]; return KM.engine.transition(t.type, t.dur); }
      if (k === 'b' || k === 'B') return KM.engine.ftb();
      if (k === 'q' || k === 'Q') return KM.engine.quickPlay(S.previewId);
      if (k === 'p' || k === 'P') { const pv = KM.getInput(S.previewId); if (pv) KM.inputs.isPlaying(pv) ? KM.inputs.pause(pv) : KM.inputs.play(pv); return; }
      if (k === 'ArrowRight') return KM.api.exec('PreviewInputNext');
      if (k === 'ArrowLeft') return KM.api.exec('PreviewInputPrevious');
      if (k === 'm' || k === 'M') return KM.replay.mark(8);
      if (k === 'F11') { e.preventDefault(); document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); }
    });
  }

  // ---------- drop file ke panel input ----------
  function initDrop() {
    const panel = $('#inputsPanel');
    panel.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    panel.addEventListener('drop', (e) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      Array.from(e.dataTransfer.files).forEach((f) => UI.addFileInput({ file: f, name: f.name, path: KM.isElectron ? window.klm.pathOf(f) : '' }));
    });
  }
  UI.fileKind = (name, mime) => {
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (/^image\//.test(mime || '') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return 'image';
    if (/^audio\//.test(mime || '') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'].includes(ext)) return 'audiofile';
    return 'video';
  };
  UI.addFileInput = function (f) {
    if (!f.url) f.url = f.path ? KM.fileUrl(f.path) : URL.createObjectURL(f.file);
    const kind = UI.fileKind(f.name, f.file && f.file.type);
    return KM.inputs.create(kind, { title: f.name.replace(/\.[^.]+$/, ''), opts: { url: f.url, path: f.path || '' } });
  };

  // ---------- splitter & dock ----------
  function initSplitter() {
    const sp = $('#splitter'), low = $('#lower');
    try { const w = localStorage.getItem('klmmix.dockw'); if (w) low.style.setProperty('--dockw', w); } catch (e) {}
    sp.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const move = (ev) => { const w = KM.clamp(innerWidth - ev.clientX - 8, 300, innerWidth * 0.7) + 'px'; low.style.setProperty('--dockw', w); try { localStorage.setItem('klmmix.dockw', w); } catch (x) {} };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  }
  UI.dockTab = function (name) {
    KM.$$('.dtabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    KM.$$('.dbody').forEach((d) => { d.hidden = d.id !== 'dock-' + name; });
    UI.currentTab = name;
    KM.dock && KM.dock.render(name);
  };

  // ---------- proyek ----------
  UI.projectData = function () {
    return {
      app: 'KLM Mix', version: KM.version, savedAt: new Date().toISOString(),
      output: { width: KM.settings.width, height: KM.settings.height, fps: KM.settings.fps },
      transitions: KM.settings.transitions, stingers: KM.settings.stingers, overlayFx: KM.settings.overlayFx,
      inputs: S.inputs.map(KM.inputs.serialize),
      scripts: KM.settings.scripts || [], shortcuts: KM.settings.shortcuts || [],
      previewId: S.previewId, programId: S.programId,
      overlays: S.overlays.map((o) => ({ inputId: o.inputId })),
      playlist: { items: KM.playlist.items, type: KM.playlist.type, dur: KM.playlist.dur, loop: KM.playlist.loop },
      audio: KM.audio.master ? { M: [KM.audio.master.vol, KM.audio.master.muted], A: [KM.audio.busA.vol, KM.audio.busA.muted], B: [KM.audio.busB.vol, KM.audio.busB.muted] } : null
    };
  };
  UI.loadProject = async function (p) {
    if (!p || (p.app !== 'KLM Mix' && p.app !== 'KLM')) { KM.toast('File preset tidak valid', 'err'); return; }
    S.inputs.slice().forEach((i) => KM.inputs.remove(i));
    S.previewId = S.programId = null;
    if (p.output) { Object.assign(KM.settings, p.output); KM.saveSettings(); KM.engine.resize(); }
    if (p.transitions) KM.settings.transitions = p.transitions;
    if (p.stingers) KM.settings.stingers = p.stingers;
    if (p.overlayFx) KM.settings.overlayFx = p.overlayFx;
    if (p.scripts && p.scripts.length) KM.settings.scripts = p.scripts;
    if (p.shortcuts && p.shortcuts.length) KM.settings.shortcuts = p.shortcuts;
    KM.saveSettings();
    let skipped = 0;
    if (KM.license) KM.license._quiet = true; // input terkunci dilewati tanpa dialog berulang
    try { for (const d of p.inputs || []) { try { KM.inputs.create(d.type, d); } catch (e) { if (e && e.locked) skipped++; else console.warn(e); } } }
    finally { if (KM.license) KM.license._quiet = false; }
    if (skipped) setTimeout(() => KM.toast('🔒 ' + skipped + ' input (UTC / Mirroring / KLMCAM) dilewati karena belum ada lisensi KLM', 'warn', 7000), 400);
    S.previewId = p.previewId; S.programId = p.programId;
    (p.overlays || []).forEach((o, i) => { S.overlays[i].inputId = o.inputId; S.overlays[i].phase = 'off'; });
    if (p.playlist) Object.assign(KM.playlist, p.playlist, { running: false, idx: -1 });
    if (p.audio && KM.audio.master) ['M', 'A', 'B'].forEach((b) => { KM.audio.setBusVol(b, p.audio[b][0]); KM.audio.setBusMute(b, p.audio[b][1]); });
    renderTransSlots();
    KM.changed('inputs');
    KM.toast('Preset dimuat: ' + (p.inputs || []).length + ' input', 'ok');
    markSaved(true);
  };
  // ---- penanda "ada perubahan belum disimpan" (untuk dialog tutup) ----
  const sig = () => { try { const d = UI.projectData(); delete d.savedAt; return JSON.stringify(d); } catch (e) { return ''; } };
  let savedSig = null, sigT = 0;
  const setTitle = () => { const n = UI.closeInfo().name; document.title = (n ? n + ' — ' : '') + 'KLM'; };
  function markSaved(afterLoad) { savedSig = sig(); clearTimeout(sigT); setTitle(); if (afterLoad) sigT = setTimeout(() => { savedSig = sig(); setTitle(); }, 2500); } // input media butuh waktu memuat metadata
  UI.isDirty = () => (savedSig == null ? S.inputs.length > 0 : sig() !== savedSig);
  UI.closeInfo = function () {
    const p = UI.projectPath || '';
    const busy = [S.recording && 'Rekaman', S.streaming && 'Streaming', S.srt && 'SRT'].filter(Boolean);
    return { path: p, name: p ? p.split(/[\\/]/).pop().replace(/\.(klmmix|json)$/i, '') : '', dirty: UI.isDirty(), inputs: S.inputs.length, busy };
  };
  /** dipanggil proses utama saat menutup aplikasi → true bila tersimpan (atau batal memilih file → false) */
  UI.saveForClose = async function () { const ok = await UI.saveProject(false); return ok === true; };
  // ---------------- tutup aplikasi: dialog bermerek + urutan penutupan yang ditunggu sampai tuntas ----------------
  const LOGO = () => KI.el('logo');
  const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => 'err'), new Promise((r) => setTimeout(() => r('timeout'), ms))]);
  function closeDialog(info) {
    return new Promise((res) => {
      let done = false; const fin = (v) => { if (done) return; done = true; res(v); m.close(); };
      const body = h('div.closedlg',
        h('div.chead', LOGO(), h('div', h('b', 'Tutup KLM?'), h('span', info.path ? 'Preset: ' + info.name : info.inputs ? 'Sesi ini belum disimpan sebagai preset' : 'Tidak ada input yang terbuka'))),
        h('div.cinfo',
          h('div' + (info.dirty ? '.dirty' : '.clean'), h('i.dot'), info.dirty ? (info.path ? 'Ada perubahan yang belum disimpan ke preset.' : info.inputs + ' input belum pernah disimpan.') : 'Semua perubahan sudah tersimpan.'),
          ...info.busy.map((b) => h('div.busy', h('i.dot'), b + ' sedang berjalan — akan diakhiri dengan benar sebelum keluar.')),
          info.path ? h('div', h('i.dot'), h('span.ell', { title: info.path }, info.path)) : null),
        h('div.cbtn',
          h('button.btn.pri' + (info.dirty ? '.wide' : ''), { onclick: () => fin('save') }, KI.el('save'), info.path ? 'Simpan preset & keluar' : 'Simpan sebagai preset baru & keluar'),
          h('button.btn' + (info.dirty ? '' : '.pri'), { onclick: () => fin('discard') }, KI.el('power'), info.dirty ? 'Keluar tanpa menyimpan' : 'Keluar'),
          h('button.btn', { onclick: () => fin('cancel') }, 'Batal')));
      const m = UI.modal('', body, [], 'sm');
      m.onclose = () => fin('cancel');
      setTimeout(() => { const b = body.querySelector(info.dirty ? '.cbtn .btn.pri' : '.cbtn .btn:nth-child(2)'); b && b.focus(); }, 50);
    });
  }
  /** urutan penutupan: tiap langkah ditunggu (dengan batas waktu) dan ditampilkan */
  UI.shutdown = async function () {
    const R = KM.rec, steps = [];
    if (S.recording) steps.push(['Menyelesaikan file rekaman', async () => { const d = R.recDone; R.stopRecording(); await d; }, 9000]);
    if (S.streaming) steps.push(['Mengakhiri live streaming', async () => { await R.stopStreaming(true); await R.liveEnd; }, 9000]);
    if (S.srt) steps.push(['Menutup output SRT', async () => { R.stopSrt(true); await new Promise((r) => setTimeout(r, 400)); }, 3000]);
    if (KM.vst && KM.vst.insts && KM.vst.insts.size) steps.push(['Menyimpan pengaturan plugin audio', () => KM.vst.flush(), 4000]);
    steps.push(['Menyimpan sesi', async () => { UI.autosave(); KM.saveSettings(); await new Promise((r) => setTimeout(r, 120)); }, 3000]);
    steps.push(['Melepas kamera & perangkat', async () => {
      S.inputs.forEach((i) => { try { i.rt && i.rt.stream && i.rt.stream.getTracks().forEach((t) => t.stop()); } catch (e) {} });
      try { KM.audio.ctx && KM.audio.ctx.state === 'running' && (await KM.audio.ctx.suspend()); } catch (e) {}
      await new Promise((r) => setTimeout(r, 150));
    }, 3000]);
    const rows = steps.map(([t]) => h('div', h('i'), t));
    const st = h('div.st', 'Menutup studio…');
    const ov = h('div#closing.stage', h('div.stg-mark', h('i.ring'), h('i.ring.b'), LOGO()), h('div.wm', 'KLM'), h('div.wm-sub', 'Kinetic Live Mixer'), h('div.sub', 'Sampai jumpa di siaran berikutnya'), st, h('div.steps', rows));
    document.body.appendChild(ov); requestAnimationFrame(() => ov.classList.add('in'));
    await new Promise((r) => setTimeout(r, 260));
    const log = [];
    for (let i = 0; i < steps.length; i++) {
      rows[i].className = 'run'; st.textContent = steps[i][0] + '…';
      const r = await within(Promise.resolve().then(steps[i][1]), steps[i][2]);
      rows[i].className = r === 'timeout' || r === 'err' ? 'warn' : 'ok'; log.push(steps[i][0] + (r === 'timeout' ? ' (lewat batas waktu)' : r === 'err' ? ' (gagal)' : ''));
      await new Promise((r2) => setTimeout(r2, 110));
    }
    st.textContent = 'Selesai';
    await new Promise((r) => setTimeout(r, 320));
    UI.shutdownLog = log;
    return log;
  };
  let closing = false;
  /** dipanggil proses utama saat jendela ditutup → 'quit' | 'cancel'. opt.auto: 'discard' | 'save' (tanpa dialog, untuk uji) */
  UI.requestClose = async function (opt) {
    if (closing) return 'cancel';
    closing = true;
    try {
      const act = (opt && opt.auto) || await closeDialog(UI.closeInfo());
      if (act === 'cancel') return 'cancel';
      if (act === 'save') { const ok = await UI.saveProject(false).catch((e) => { KM.toast('Gagal menyimpan preset: ' + e.message, 'err', 7000); return false; }); if (ok !== true) return 'cancel'; }
      await UI.shutdown();
      return 'quit';
    } finally { closing = false; }
  };
  UI.saveProject = async function (asNew) {
    try { if (KM.vst && KM.vst.flush) await KM.vst.flush(); } catch (e) {}
    const json = JSON.stringify(UI.projectData(), null, 1);
    if (KM.isElectron) {
      let path = !asNew && UI.projectPath;
      if (!path) path = await window.klm.invoke('dialog:save', { title: 'Simpan Preset / Proyek KLM', defaultPath: KM.joinPath(await KM.defaultFolder('doc'), 'Preset-' + KM.stamp() + '.klmmix'), filters: [{ name: 'Preset KLM', extensions: ['klmmix'] }] });
      if (!path) return false;
      await window.klm.invoke('file:write-text', path, json);
      UI.projectPath = path; KM.toast('Preset tersimpan: ' + path, 'ok');
    } else KM.downloadBlob(new Blob([json], { type: 'application/json' }), 'Preset-' + KM.stamp() + '.klmmix');
    markSaved();
    return true;
  };
  UI.openProject = async function () {
    if (KM.isElectron) {
      const [p] = await window.klm.invoke('dialog:open', { title: 'Buka Preset KLM', filters: [{ name: 'Preset KLM', extensions: ['klmmix', 'json'] }] });
      if (!p) return;
      try { await UI.loadProject(JSON.parse(await window.klm.invoke('file:read-text', p))); UI.projectPath = p; } catch (e) { KM.toast('Gagal membuka: ' + e.message, 'err'); }
    } else {
      const [f] = await KM.pickFiles('.klmmix,.json');
      if (f) try { await UI.loadProject(JSON.parse(await f.file.text())); } catch (e) { KM.toast('Gagal membuka: ' + e.message, 'err'); }
    }
  };
  UI.newProject = async function () {
    if (S.inputs.length && !(await UI.confirm(UI.isDirty() ? 'Mulai preset baru? Perubahan yang belum disimpan akan hilang dan semua input ditutup.' : 'Mulai preset baru? Semua input akan ditutup.', 'Preset baru'))) return;
    S.inputs.slice().forEach((i) => KM.inputs.remove(i));
    KM.playlist.items = []; UI.projectPath = null; savedSig = null; KM.changed('inputs');
  };
  let lastAuto = '';
  UI.autosave = function () {
    if (!S.inputs.length) return;
    try { const j = JSON.stringify(UI.projectData()); if (j !== lastAuto) { localStorage.setItem('klmmix.autosave', j); lastAuto = j; } } catch (e) {}
  };
  UI.restoreAutosave = async function (ask) {
    let p; try { p = JSON.parse(localStorage.getItem('klmmix.autosave') || 'null'); } catch (e) {}
    if (!p || !p.inputs || !p.inputs.length) { if (ask) KM.toast('Tidak ada sesi tersimpan'); return; }
    if (ask !== 'silent' && !(await UI.confirm('Pulihkan sesi terakhir (' + p.inputs.length + ' input, ' + new Date(p.savedAt).toLocaleString('id-ID') + ')?', 'Pulihkan'))) return;
    await UI.loadProject(p);
    clearTimeout(sigT); savedSig = null; // sesi pulihan belum tersimpan sebagai preset

  };

  // ---------- init ----------
  UI.init = function () {
    $('#ver').textContent = 'v' + KM.version + (KM.isElectron ? '' : ' · web');
    const bl = $('#brandLogo'); if (bl) bl.replaceWith(KI.el('logo'));
    $('#bb-srt').addEventListener('contextmenu', (e) => { e.preventDefault(); KM.dialogs.settings('srt'); });
    $('#bb-score').addEventListener('contextmenu', (e) => { e.preventDefault(); UI.utcPanel(true, 'score'); });
    $('#bb-utc').addEventListener('contextmenu', (e) => { e.preventDefault(); UI.utcPanel(true, 'acara'); });
    syncDockTabs();
    renderTransSlots(); initTbar(); initShortcuts(); initDrop(); initSplitter();
    KM.$$('.dtabs button').forEach((b) => b.addEventListener('click', () => UI.dockTab(b.dataset.tab)));
    KM.$$('.dd > .mbtn').forEach((b) => b.addEventListener('click', () => b.parentElement.classList.toggle('open')));
    document.addEventListener('mousedown', (e) => { if (!e.target.closest('.dd')) KM.$$('.dd.open').forEach((d) => d.classList.remove('open')); });
    UI.renderCards(); updateBars(); initPvGrid(); initLayout();
    // gabungkan banyak perubahan menjadi satu update per frame (UI lebih ringan)
    let pendRender = false, pendUpdate = false, raf = 0;
    const flush = () => { raf = 0; if (pendRender) UI.renderCards(); else if (pendUpdate) UI.updateCards(); pendRender = pendUpdate = false; updateBars(); };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(flush); if (document.hidden) setTimeout(() => { if (raf) { cancelAnimationFrame(raf); flush(); } }, 300); };
    KM.on('change', (w) => {
      if (w === 'tbar' || w === 'audio-vol') return;
      if (w === 'inputs') pendRender = true; else pendUpdate = true;
      schedule();
    });
    KM.on('tally', () => { pendUpdate = true; schedule(); });
    $('#st-perf').addEventListener('click', () => KM.perf.cycle());
    KM.on('settings', () => { updateBars(); });
    setInterval(tickStatus, 250);
    setInterval(() => { if (!document.hidden) tickCards(); }, 40); // meter audio & progres video ±25 fps (transform saja, ringan)
    setInterval(UI.autosave, 10000);
    // tampilkan status play terbaru
    KM.on('change', (w) => { if (w === 'input') setTimeout(UI.syncLiveThumbs, 50); });
    setInterval(() => { if (document.hidden) return; KM.$$(CARD_SEL).forEach((c) => { syncLiveThumb(c); const b = c.querySelector('.cb.play'); if (b && c._inp) { const t = KM.inputs.isPlaying(c._inp) ? 'pause' : 'play'; if (b._t !== t) { b._t = t; b.replaceChildren(KI.el(t)); } } }); }, 300);
    ['play', 'playing', 'pause', 'seeked', 'emptied'].forEach((ev) => document.addEventListener(ev, () => { clearTimeout(UI._lt); UI._lt = setTimeout(() => { UI.syncLiveThumbs(); UI.updateCards(); }, 30); }, true)); // + tombol play/pause kartu ikut (mis. video selesai / berhenti di Mark Out) // video mulai/berhenti → thumbnail live langsung ikut
    // layar pembuka
    setTimeout(() => { const sp = $('#splash'); if (sp) { sp.classList.add('done'); setTimeout(() => sp.remove(), 600); } }, 450);
  };
})(window.KM);
