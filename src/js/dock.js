/* KLM - panel samping: Mixer Audio, UTC Acara, UTC Score, KLMCAM, Title, Replay, Playlist, PTZ, Skrip
 * Tab UTC Acara / UTC Score / KLMCAM hanya muncul bila inputnya sudah ditambahkan. */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const DK = KM.dock = { titleId: null };
  const H = () => KM.dialogs.helpers;

  // =================== AUDIO MIXER ===================
  const vus = [];
  function strip(name, opts) {
    const vu = h('canvas.vu', { width: 14, height: 150 });
    const fader = h('input', { type: 'range', min: 0, max: 100, step: 1, value: opts.vol, title: 'Volume', oninput: () => { opts.onVol(+fader.value); val.textContent = fader.value; } });
    fader.addEventListener('dblclick', () => { fader.value = 100; fader.dispatchEvent(new Event('input')); });
    const val = h('span.vv', String(opts.vol));
    const el = h('div.strip' + (opts.master ? '.master' : '') + (opts.live ? '.live' : ''),
      h('div.sn', { title: name }, name),
      h('div.fz', vu, fader),
      val,
      h('div.sb', opts.buttons),
      opts.buses ? h('div.sb', opts.buses) : null,
      opts.gear || null);
    vus.push({ vu, meter: opts.meter, el, inp: opts.inp, fader, val, get: opts.get });
    return el;
  }
  // ---- jangan menyusun ulang panel saat pengguna sedang menggeser / mengetik di dalamnya ----
  // Dulu tiap perubahan (mis. volume Master/Bus, info HP, status input) menyusun ulang isi panel ±120 ms kemudian: fader yang
  // sedang digeser diganti elemen baru → geseran terputus ("tidak bisa digeser"), mixer melompat kembali ke kiri.
  let pdown = false; const pend = new Map();
  const inDock = (el) => !!(el && el.closest && el.closest('#dock .dbody'));
  function busy() {
    if (pdown) return true;
    const a = document.activeElement;
    return inDock(a) && ((a.tagName === 'INPUT' && /^(text|number|search|email|url|tel|password)$/.test(a.type)) || a.tagName === 'TEXTAREA' || a.isContentEditable);
  }
  function later(tab, fn) { if (busy()) { pend.set(tab, fn); return; } keepScroll(fn); }
  function flush() { if (busy() || !pend.size) return; const fs = [...pend]; pend.clear(); for (const [tab, fn] of fs) if (DK.cur === tab) keepScroll(fn); }
  // posisi geser mendatar (mixer) & gulir panel dipertahankan saat isinya disusun ulang
  function keepScroll(fn) {
    const m = document.querySelector('#dock .dbody:not([hidden]) .mixer'), x = m ? m.scrollLeft : 0;
    try { fn(); } catch (e) { console.error('dock', e); }
    if (x) { const m2 = document.querySelector('#dock .dbody:not([hidden]) .mixer'); if (m2) m2.scrollLeft = x; }
  }
  document.addEventListener('pointerdown', (e) => { if (inDock(e.target)) pdown = true; }, true);
  const up = () => { if (!pdown) return; pdown = false; setTimeout(flush, 40); };
  document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true); window.addEventListener('blur', up);
  document.addEventListener('focusout', (e) => { if (inDock(e.target)) setTimeout(flush, 40); }, true);
  DK.later = later;
  const cb = (label, on, cls, title, fn) => h('button.cb.' + cls + (on ? '.on' : ''), { title, onclick: fn }, label);

  function renderAudio() {
    const box = KM.$('#dock-audio');
    vus.length = 0;
    const A = KM.audio; A.init();
    const mx = h('div.mixer');
    const busStrip = (b, label) => {
      const bus = A.busOf(b);
      return strip(label, {
        master: true, vol: bus.vol, meter: bus.meter, onVol: (v) => A.setBusVol(b, v), get: () => A.busOf(b).vol,
        buttons: [cb('M', bus.muted, 'mute', 'Mute', () => { A.setBusMute(b); renderAudio(); }),
          b === 'M' ? cb('🎧', KM.settings.monitorAudio, 'solo', 'Monitor headphone', () => { A.setMonitor(!KM.settings.monitorAudio); KM.saveSettings(); renderAudio(); }) : h('span'),
          h('span')],
        gear: b === 'M' ? h('button.cb.fx' + ((KM.settings.masterFx || []).some((x) => x.on !== false) ? '.on' : ''), { style: { width: '100%' }, title: 'Rak efek Master (EQ, kompresor, limiter siaran…)', onclick: () => KM.afx.open('master') }, 'FX Master' + ((KM.settings.masterFx || []).length ? ' ' + KM.settings.masterFx.length : '')) : null
      });
    };
    // Bus A / B hanya tampil bila diaktifkan (Pengaturan → Audio); loudness (LUFS) ada di Pengaturan → Audio
    mx.append(busStrip('M', 'MASTER'), ...['A', 'B'].filter((b) => A.busOn(b)).map((b) => busStrip(b, 'Bus ' + b)));
    S.inputs.forEach((inp) => {
      const st = A.strips.get(inp.id); if (!st) return;
      const a = inp.audio;
      const tog = (k, title) => cb(k, a[k], 'bus', title, () => { KM.audio.set(inp, k, !a[k]); renderAudio(); });
      mx.append(strip(KM.inputNum(inp) + '. ' + inp.title, {
        inp, vol: a.vol, meter: st.meter, live: KM.engine.isLive(inp), onVol: (v) => { a.vol = v; KM.audio.apply(inp); KM.changed('audio-vol'); }, get: () => a.vol,
        buttons: [cb('🔇', a.mute, 'mute', 'Mute', () => { KM.audio.set(inp, 'mute', null); renderAudio(); }),
          cb('S', a.solo, 'solo', 'Solo (dengar di headphone saja)', () => { KM.audio.set(inp, 'solo', !a.solo); renderAudio(); }),
          cb('A', a.auto, 'auto', 'Auto: audio ikut video (hanya bunyi saat di Program)', () => { KM.audio.set(inp, 'auto', !a.auto); renderAudio(); })],
        buses: [tog('M', 'Kirim ke Master')].concat(['A', 'B'].filter((b) => A.busOn(b)).map((b) => tog(b, 'Kirim ke Bus ' + b))),
        gear: h('div.sb2', h('button.cb.fx' + ((a.fx || []).some((x) => x.on !== false) ? '.on' : ''), { title: 'Rak efek & plugin: ' + ((a.fx || []).map((x) => (KM.afx.defs[x.type] || {}).name).filter(Boolean).join(' → ') || 'kosong'), onclick: () => KM.afx.open(inp) }, 'FX' + ((a.fx || []).length ? ' ' + a.fx.length : '')),
          h('button.cb', { title: 'Pengaturan audio input (EQ dasar, gate, delay, routing)', onclick: () => KM.dialogs.inputSettings(inp, 'audio') }, KI.el('settings')))
      }));
    });
    const ua = KM.utc && KM.utc.audioStrip(), ust = ua && A.strips.get(ua.id);
    if (ust) mx.append(strip('🎬 UTC Opening/Closing', {
      vol: ua.audio.vol, meter: ust.meter, onVol: (v) => { ua.audio.vol = v; KM.audio.apply(ua); },
      buttons: [cb('🔇', ua.audio.mute, 'mute', 'Mute suara video opening/closing', () => { ua.audio.mute = !ua.audio.mute; KM.audio.apply(ua); renderAudio(); }), h('span'), h('span')]
    }));
    if (!A.strips.size) mx.append(h('div.muted', { style: { alignSelf: 'center', padding: '10px' } }, 'Tambahkan input video/kamera/mic/KLMCAM untuk memunculkan channel audio.'));
    box.replaceChildren(mx);
  }
  // ---- panel LOUDNESS (LUFS) — tampil di Pengaturan → Audio ----
  let loudEl = null;
  DK.loudPanel = function () {
    const el = loudStrip();
    const t = setInterval(() => { if (!el.isConnected) { if (el._seen) clearInterval(t); return; } el._seen = true; if (!document.hidden) drawLoud(); }, 100);
    return el;
  };
  function loudStrip() {
    const LD = KM.loud, T = LD.TARGETS;
    const bar = h('canvas.lbar', { width: 34, height: 150 });
    const v = (k, lbl, title) => h('div.lv', { title }, h('span', lbl), h('b', { 'data-k': k }, '—'));
    const tgt = h('select.lsel', { title: 'Target loudness platform', onchange: () => { KM.settings.loudTarget = tgt.value; KM.saveSettings(); } },
      Object.entries(T).map(([k, t]) => h('option', { value: k, selected: (KM.settings.loudTarget || 'yt') === k }, t.v + '  ' + t.l.split(' (')[0])));
    const el = h('div.strip.master.loud', { title: 'Loudness Master (LUFS, standar ITU BS.1770 / EBU R128) — diukur dari audio yang dikirim ke rekaman & streaming' },
      h('div.sn', 'LOUDNESS'),
      h('div.lz', bar, h('div.lvals', v('m', 'M', 'Momentary (0,4 detik)'), v('s', 'S', 'Short-term (3 detik)'), v('i', 'I', 'Integrated (sejak awal/reset) — angka yang dinilai YouTube/Facebook'), v('tp', 'TP', 'True peak tertinggi (dBTP) — sebaiknya di bawah -1'), v('gr', 'GR', 'Pengurangan oleh limiter Master (dB)'))),
      tgt,
      h('div.sb2', h('button.cb' + (KM.settings.masterLimiter !== false ? '.lim.on' : '.lim'), { title: 'Limiter true-peak Master (ceiling ' + LD.ceiling() + ' dBTP) — klik untuk ' + (KM.settings.masterLimiter !== false ? 'matikan' : 'nyalakan'), onclick: (e) => { KM.audio.setLimiter(KM.settings.masterLimiter === false); KM.saveSettings(); e.currentTarget.classList.toggle('on', KM.settings.masterLimiter !== false); KM.changed('settings'); } }, 'LIMIT'),
        h('button.cb', { title: 'Reset Integrated & True peak (mulai ukur ulang, mis. di awal acara)', onclick: () => { LD.reset(); drawLoud(); } }, KI.el('rotate-ccw'))));
    if (!LD.ok) el.classList.add('wait');
    loudEl = el;
    return el;
  }
  function drawLoud() {
    const el = loudEl; if (!el || !el.isConnected) return;
    const LD = KM.loud, tg = LD.target(), c = el.querySelector('canvas.lbar'), H2 = c.clientHeight || 150;
    if (c.height !== H2) c.height = H2;
    const g = c.getContext('2d'), lo = -40, hi = 0, y = (db) => H2 - KM.clamp((db - lo) / (hi - lo), 0, 1) * H2;
    g.fillStyle = '#05070a'; g.fillRect(0, 0, 34, H2);
    g.fillStyle = 'rgba(30,194,107,.16)'; g.fillRect(0, y(tg + 2), 34, y(tg - 2) - y(tg + 2)); // zona target ±2 LU
    const s = LD.s, col = !isFinite(s) ? '#334' : s > tg + 3 ? '#ef4444' : s > tg + 1 ? '#facc15' : s < tg - 6 ? '#3d8bff' : '#22c55e';
    if (isFinite(s)) { g.fillStyle = col; g.fillRect(6, y(s), 14, H2 - y(s)); }
    if (isFinite(LD.m)) { g.fillStyle = '#fff'; g.fillRect(4, y(LD.m) - 1, 18, 2); }
    g.fillStyle = '#1ec26b'; g.fillRect(0, y(tg) - 1, 34, 2);
    const gr = Math.min(0, LD.gr || 0); if (gr < -0.05) { g.fillStyle = '#f59e0b'; g.fillRect(25, 0, 6, Math.min(H2, (-gr / 12) * H2)); }
    g.fillStyle = '#ffffff30'; g.font = '8px sans-serif'; [-10, -20, -30].forEach((d) => { g.fillRect(0, y(d), 4, 1); });
    const set = (k, val, cls) => { const b = el.querySelector('b[data-k="' + k + '"]'); if (!b) return; if (b._v !== val) { b._v = val; b.textContent = val; } b.className = cls || ''; };
    set('m', LD.fmt(LD.m)); set('s', LD.fmt(LD.s), isFinite(s) ? (Math.abs(s - tg) <= 2 ? 'ok' : s > tg + 2 ? 'hi' : 'lo') : '');
    const I = LD.i; set('i', LD.fmt(I), isFinite(I) && LD.dur > 10 ? (Math.abs(I - tg) <= 1.5 ? 'ok' : I > tg ? 'hi' : 'lo') : '');
    set('tp', isFinite(LD.tpMax) && LD.tpMax > -70 ? LD.tpMax.toFixed(1) : '—', LD.tpMax > LD.ceiling() + 0.05 ? 'hi' : '');
    set('gr', gr < -0.05 ? gr.toFixed(1) : '0', gr < -6 ? 'hi' : '');
    el.classList.toggle('wait', !LD.ok);
  }
  function drawVu(c, m) {
    const ctx = c.getContext('2d'), H2 = c.clientHeight || 150;
    if (c.height !== H2) c.height = H2;
    KM.audio.readMeter(m);
    ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, 14, H2);
    const lvl = (v) => KM.clamp((KM.audio.toDb(v) + 60) / 60, 0, 1);
    [[m.peakL, m.holdL, 0], [m.peakR, m.holdR, 7]].forEach(([p, hold, x]) => {
      const hh = lvl(p) * H2;
      const g = ctx.createLinearGradient(0, H2, 0, 0); g.addColorStop(0, '#16a34a'); g.addColorStop(0.7, '#22c55e'); g.addColorStop(0.85, '#facc15'); g.addColorStop(1, '#ef4444');
      ctx.fillStyle = g; ctx.fillRect(x, H2 - hh, 6, hh);
      ctx.fillStyle = '#fff'; ctx.fillRect(x, H2 - lvl(hold) * H2, 6, 2);
    });
    ctx.fillStyle = '#ffffff22'; [-6, -12, -20, -30, -40].forEach((db) => ctx.fillRect(0, H2 - (db + 60) / 60 * H2, 14, 1));
  }
  setInterval(() => {
    if (DK.cur !== 'audio' || document.hidden) return;
    vus.forEach((v) => {
      drawVu(v.vu, v.meter); if (v.inp) v.el.classList.toggle('live', KM.engine.isLive(v.inp));
      // volume yang diubah dari luar (HP Remote, API, skrip) langsung terlihat tanpa menyusun ulang panel
      if (v.get && !pdown) { const g = Math.round(v.get()); if (isFinite(g) && +v.fader.value !== g) { v.fader.value = g; v.val.textContent = String(g); } }
    });
  }, 40);

  // =================== TITLE UTC KLM ACARA ===================
  DK.selectTitle = (id) => { DK.titleId = id; if (DK.cur === 'title') renderTitle(); };
  DK.titleEditor = function (inp) {
    const o = inp.opts, T = KM.titles, { sel, row } = H();
    const f = T.fields(inp);
    const wrap = h('div');
    const rebuild = () => wrap.replaceWith(DK.titleEditor(inp));
    wrap.append(
      row('Template', sel(Object.entries(T.TPL).map(([k, t]) => [k, t.group + ' • ' + t.name]), o.template, (v) => { o.template = v; if (/^Title: /.test(inp.title)) inp.title = 'Title: ' + T.TPL[v].name; KM.changed('inputs'); rebuild(); })),
      row('Tema', sel(Object.entries(T.THEMES).map(([k, t]) => [k, t.name]), o.theme, (v) => { o.theme = v; KM.changed('title'); })));
    T.defs(inp).forEach((fd) => {
      const el = fd.multi ? h('textarea.grow', { rows: 2, value: f[fd.k] }) : h('input.grow', { value: f[fd.k] });
      el.addEventListener('input', () => T.setField(inp, fd.k, el.value));
      if (fd.k === 'arab') { el.dir = 'rtl'; el.style.fontSize = '18px'; }
      wrap.append(row(fd.label, el));
    });
    if (o.template === 'logo') {
      wrap.append(row('Logo (PNG)', h('button.btn.sm', { onclick: async () => {
        const [file] = await KM.pickFiles('image/*'); if (!file) return;
        const rd = new FileReader(); rd.onload = () => { o.logo = rd.result; T.loadLogo(inp); KM.changed('title'); }; rd.readAsDataURL(file.file);
      } }, 'Pilih logo…'), o.logo ? h('button.btn.sm', { onclick: () => { o.logo = ''; T.loadLogo(inp); KM.changed('title'); } }, 'Hapus logo') : null));
    }
    if (o.template === 'custom') wrap.append(h('div.row', h('button.btn.pri', { onclick: () => KM.designer.open(inp) }, '🎨 Buka Title Designer')));
    if (o.template === 'countdown') {
      wrap.append(h('div.row', h('label', 'Hitung mundur'), h('button.btn.sm.green', { onclick: () => T.countdown(inp, 'start') }, '▶ Mulai'), h('button.btn.sm', { onclick: () => T.countdown(inp, 'pause') }, '⏸ Jeda'), h('button.btn.sm', { onclick: () => T.countdown(inp, 'reset') }, '↺ Reset')));
    }
    // daftar antrian (mis. daftar nama pembicara)
    const ta = h('textarea.grow', { rows: 4, placeholder: T.defs(inp).map((x) => x.label).join(' | ') + '\n(satu baris per item)', value: o.list.map((r) => r.join(' | ')).join('\n') });
    ta.addEventListener('change', () => { o.list = ta.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split('|').map((s) => s.trim())); KM.changed('title'); });
    wrap.append(h('div.sec', { style: { marginTop: '8px', background: 'var(--bg2)' } }, h('h4', 'Antrian data (mis. daftar nama) ', h('span.pill', o.list.length ? (o.listIdx + 1) + '/' + o.list.length : 'kosong')),
      ta,
      h('div.row', h('button.btn.sm', { title: 'Impor CSV/Excel (Simpan sebagai CSV). Baris pertama boleh berisi nama field.', onclick: async () => { await KM.designer.importCsv(inp); rebuild(); } }, '📥 Impor CSV'),
        h('button.btn.sm', { onclick: () => { T.prev(inp); rebuild(); } }, '⏮ Sebelumnya'), h('button.btn.sm.pri', { onclick: () => { T.next(inp); rebuild(); } }, 'Berikutnya ⏭'),
        h('span.muted', 'Kolom dipisah "|" sesuai urutan field'))));
    return wrap;
  };

  function renderTitle() {
    const box = KM.$('#dock-title');
    const titles = S.inputs.filter((i) => i.type === 'title');
    const add = (tpl) => { const inp = KM.inputs.create('title', { opts: { template: tpl, theme: 'emas' } }); DK.titleId = inp.id; renderTitle(); };
    const quick = h('div.row', h('span.muted', 'Cepat:'), ...[['lt-klasik', 'Lower third'], ['running', 'Running text'], ['logo', 'Logo'], ['jam', 'Jam'], ['pengantin', 'Pengantin'], ['pengajian', 'Pengajian'], ['countdown', 'Countdown']].map(([k, l]) => h('button.btn.sm', { onclick: () => add(k) }, '＋ ' + l)),
      h('button.btn.sm', { onclick: () => { KM.designer.open(); } }, '🎨 Desain sendiri'),
      h('button.btn.sm.pri', { onclick: () => KM.dialogs.addInput('title') }, 'Semua template…'));
    if (!titles.length) { box.replaceChildren(h('div.sec', h('h4', 'Title Cepat (kanvas)'), h('p.muted', 'Grafis acara lengkap ada di tab 🎬 UTC Acara. Title cepat berbasis kanvas — tambahkan:'), quick)); return; }
    let inp = KM.getInput(DK.titleId); if (!inp || inp.type !== 'title') { inp = titles[0]; DK.titleId = inp.id; }
    const { sel } = H();
    const pv = h('canvas', { width: 384, height: 216, style: { width: '100%', background: 'repeating-conic-gradient(#333 0 25%, #222 0 50%) 0 0/20px 20px', borderRadius: '6px', display: 'block' } });
    DK.titlePv = { canvas: pv, inp };
    let ch = 0;
    const isOn = () => S.overlays.some((o) => o.inputId === inp.id && (o.phase === 'in' || o.phase === 'on'));
    box.replaceChildren(
      h('div.sec', h('div.row', sel(titles.map((t) => [t.id, KM.inputNum(t) + '. ' + t.title]), inp.id, (v) => { DK.titleId = v; renderTitle(); }),
        h('button.btn.sm', { onclick: () => KM.engine.setPreview(inp.id) }, '→ Preview'), h('button.btn.sm', { onclick: () => KM.dialogs.inputSettings(inp, 'posisi') }, 'Posisi')), quick),
      h('div.sec', pv,
        h('div.row', { style: { marginTop: '8px' } }, h('label', 'Overlay'), sel([[0, '1'], [1, '2'], [2, '3'], [3, '4']], ch, (v) => { ch = +v; }),
          h('button.btn.green', { onclick: () => KM.engine.overlay(ch, inp.id, 'in') }, '▶ TAMPIL (In)'),
          h('button.btn.red', { onclick: () => KM.engine.overlay(ch, null, 'out') }, '■ SEMBUNYI (Out)'),
          h('span.pill' + (isOn() ? '.red' : ''), isOn() ? 'ON AIR' : 'off'))),
      h('div.sec', DK.titleEditor(inp)));
  }
  setInterval(() => {
    if (DK.cur !== 'title' || !DK.titlePv) return;
    const { canvas, inp } = DK.titlePv; if (!inp.rt.canvas) return;
    const c = canvas.getContext('2d'); c.clearRect(0, 0, 384, 216);
    const hidden = inp.rt.anim.phase === 'hidden';
    if (hidden) { KM.titles.reset(inp); }
    KM.titles.render(inp, KM.now());
    c.drawImage(inp.rt.canvas, 0, 0, 384, 216);
    if (hidden) KM.titles.hideNow(inp);
    inp.rt.srcFrame = -1;
  }, 100);

  // =================== INSTANT REPLAY ===================
  function renderReplay() {
    const RP = KM.replay, rs = KM.settings.replay, { sel } = H();
    const box = KM.$('#dock-replay');
    box.replaceChildren(
      h('div.sec', h('h4', 'Buffer ', h('span.pill' + (RP.enabled ? '.red' : ''), RP.enabled ? '● MEREKAM ' + rs.seconds + ' dtk' : 'mati')),
        h('div.row', h('button.btn' + (RP.enabled ? '.red' : '.green'), { onclick: () => { RP.setEnabled(); renderReplay(); } }, RP.enabled ? '■ Matikan buffer' : '● Aktifkan buffer'),
          sel([['program', 'Sumber: Program']].concat(S.inputs.filter((i) => !KM.inputTypes[i.type].noVideo && i.type !== 'replay').map((i) => [i.id, 'Sumber: ' + KM.inputNum(i) + '. ' + i.title])), rs.source, (v) => { rs.source = v; KM.saveSettings(); })),
        h('div.row', h('label', 'Tandai event'), ...[5, 8, 12, 15].map((s) => h('button.btn.sm', { onclick: () => { RP.mark(s); renderReplay(); } }, s + ' dtk'))),
        h('div.row', h('label', 'Kecepatan'), ...[[0.25, '25%'], [0.5, '50%'], [0.75, '75%'], [1, '100%']].map(([v, l]) => h('button.btn.sm' + (RP.speed === v ? '.on' : ''), { onclick: () => { RP.setSpeed(v); renderReplay(); } }, l))),
        // KLM Native N3: sudut kamera (replay multi-kamera di mesin native)
        RP.cur && RP.cur.native && RP.cur.angles.length > 1 ? h('div.row', h('label', 'Sudut'), ...RP.cur.angles.map((g, i) => h('button.btn.sm' + ((RP.cur.angle || 0) === i ? '.on' : ''), { onclick: () => { RP.setAngle(i); renderReplay(); } }, g.name))) : null,
        KM.isElectron && KM.nengine && KM.nengine.ringUsable && KM.nengine.ringUsable() ? h('div.row', { style: { flexWrap: 'wrap', gap: '4px' } }, h('label', 'Kamera replay (mesin)'),
          ...S.inputs.filter((i) => !KM.inputTypes[i.type].noVideo && !['replay', 'mix', 'draw'].includes(i.type)).map((i) => { const on = (rs.cams || []).includes(i.id);
            return h('button.btn.sm' + (on ? '.on' : ''), { title: 'Maks. 4 kamera + Program; berlaku saat buffer dinyalakan ulang', onclick: () => { const l = (rs.cams || []).filter((x) => x !== i.id); if (!on) l.push(i.id); rs.cams = l.slice(-4); KM.saveSettings(); renderReplay(); } }, KM.inputNum(i) + '. ' + i.title); }),
          h('span.muted', (rs.cams || []).length ? '' : '(kosong = semua kamera, KLMCAM, Call, stream; maks. 4)')) : null,
        RP.native ? h('p.muted', '⚡ Mesin native merekam ' + RP.angles.length + ' sudut: ' + RP.angles.map((g) => g.name).join(', ') + '. Event tersimpan sebagai file di folder rekaman/Replay.') : null,
        h('div.row', h('button.btn.pri', { onclick: () => RP.playToProgram(null, true) }, '▶ Putar event terakhir ke Program (auto kembali)'),
          h('button.btn', { onclick: () => { RP.mark(8); RP.setSpeed(0.5); RP.playToProgram(null, true); renderReplay(); } }, '⚡ Tandai + putar slow-mo'))),
      h('div.sec', h('h4', 'Event (' + RP.events.length + ')'),
        RP.events.length ? h('div.list', RP.events.map((e) => h('div.li' + (RP.cur === e ? '.on' : ''), h('span.grow', e.name + ' • ' + e.sec.toFixed(1) + 's'),
          h('button.btn.sm', { title: 'Muat & putar di input replay', onclick: () => { RP.play(e.id); renderReplay(); } }, '▶'),
          h('button.btn.sm', { title: 'Putar ke Program', onclick: () => RP.playToProgram(e.id, true) }, '📺'),
          h('button.btn.sm', { onclick: () => { RP.remove(e.id); renderReplay(); } }, '✕')))) : h('p.muted', 'Aktifkan buffer, lalu tekan tombol "Tandai" (atau tombol M di keyboard) setelah momen penting.')),
      h('p.muted', 'Hotkey: M = tandai 8 detik. API: ReplayMark, ReplayPlayLastEventToOutput, ReplaySetSpeed.'));
  }

  // =================== kerangka panel samping: kepala tetap + bagian yang bisa dilipat, menyesuaikan lebar ===================
  const foldState = () => (KM.settings.dockOpen = KM.settings.dockOpen || {});
  const stop = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(e); };
  function fold(key, title, o, ...kids) {
    o = o || {};
    const st = foldState(), open = st[key] != null ? st[key] : o.open !== false;
    const d = h('details.sec.fold' + (o.wide ? '.wide' : '') + (o.cls ? '.' + o.cls : ''), { open },
      h('summary', KI.el('chev-right'), h('span.ft', title), o.badge || null, h('span.grow'), ...(o.tools || []).filter(Boolean)),
      h('div.fb', ...kids));
    d.addEventListener('toggle', () => { st[key] = d.open; KM.saveSettings(); });
    return d;
  }
  const tool = (label, title, fn, cls) => h('button.btn.sm' + (cls || ''), { title, onclick: stop(fn) }, label);
  const badge = (on, txt) => (on ? h('span.pill.ok', txt || 'TAMPIL') : null);
  function phead(icon, title, sub, air, ...rows) {
    return h('div.phead.wide', h('div.pt', h('span.pi', KI.el(icon)), h('div.ptx', h('b', title), sub ? h('small', sub) : null), air || null), ...rows.filter(Boolean));
  }

  // =================== KLMCAM (muncul bila ada input KLMCAM) ===================
  function renderPhone() {
    const box = KM.$('#dock-phone'), L = KM.link, urls = KM.dialogs.phoneUrls();
    const ae = document.activeElement; if (ae && box.contains(ae) && /INPUT|SELECT/.test(ae.tagName)) return; // sedang menggeser zoom / memilih
    const cams = S.inputs.filter((i) => i.type === 'klmcam');
    const u = urls[0] || {};
    const QS = [['720p30', '720p 30'], ['720p60', '720p 60'], ['1080p30', '1080p 30'], ['1080p60', '1080p 60'], ['1440p30', '1440p 30 (2K)'], ['2160p30', 'Maks HP (4K) 30']];
    const on = cams.filter((i) => i.rt.camId && L.peers.get(i.rt.camId)).length;
    // fps kamera HP tidak sebanding dengan fps output (mis. 60 → 50p): tiap ±6 frame satu terlewat → gerak tampak sedikit patah.
    // Itu sifat konversi, bukan gangguan jaringan — beri tahu cara memperbaikinya.
    const fpsHint = (i) => {
      const c = Math.round(+(i && (i.want || i.fps)) || 0), o = Math.round(+KM.settings.fps || 0); if (c < 20 || o < 20) return '';
      const okR = (a, b) => Math.abs(a / b - Math.round(a / b)) < 0.04;
      return okR(c, o) || okR(o, c) ? '' : '⚠ kamera ' + c + ' fps vs output ' + o + 'p: gerak sedikit patah — samakan (Output ' + (c >= 50 ? '60p/30p' : '30p/60p') + ')';
    };
    const card = (inp) => {
      const peer = inp.rt.camId ? L.peers.get(inp.rt.camId) : null, tl = KM.engine.tallyOf(inp), o = inp.opts;
      const zv = h('span.muted.zv', (inp.rt.zoom || 1).toFixed(1) + '×');
      const zr = L.zoomRange(inp);
      const z = h('input', { type: 'range', min: zr.min, max: zr.max, step: 0.05, value: inp.rt.zoom || zr.min, title: zr.hw ? 'Zoom lensa HP' : 'Zoom digital', oninput: () => { L.zoomTo(inp, +z.value); zv.textContent = (+z.value).toFixed(1) + '×'; } });
      const q = h('select', { title: 'Kualitas video HP', onchange: () => { o.quality = q.value; L.camControl(inp, 'quality', q.value); } }, QS.map(([v, l]) => h('option', { value: v, selected: v === o.quality }, l)));
      // shutter, penguat Wi-Fi & ringan otomatis diatur di HP; nilai yang tampil = nilai yang sedang dipakai HP
      const po = (peer && peer.info && peer.info.opt) || null;
      const SS = [['auto', 'Otomatis tepat'], ['cam', 'Bawaan HP'], ['50', '1/50'], ['60', '1/60'], ['100', '1/100'], ['120', '1/120'], ['250', '1/250'], ['500', '1/500'], ['1000', '1/1000']];
      const wb = h('select', { title: 'Penguat koneksi Wi-Fi: Wi-Fi HP mode latensi rendah (aplikasi APK) + bitrate mengikuti kemampuan jaringan → real-time', disabled: !po, onchange: () => L.camControl(inp, 'camopt', { boost: wb.value === '1' }) }, [['1', 'Aktif'], ['0', 'Mati']].map(([v, l]) => h('option', { value: v, selected: po && (po.boost !== false) === (v === '1') }, l)));
      const al = h('select', { title: 'Ringan otomatis: bila HP tidak sanggup, kualitas diturunkan sendiri agar tetap mulus', disabled: !po, onchange: () => L.camControl(inp, 'camopt', { auto: al.value === '1' }) }, [['1', 'Aktif'], ['0', 'Mati']].map(([v, l]) => h('option', { value: v, selected: po && (po.auto !== false) === (v === '1') }, l)));
      const wf = peer && peer.info && peer.info.wifi;
      const ss = h('select', { title: po && po.shutterOk === false ? 'HP ini tidak mengizinkan shutter diatur (memakai otomatis HP)' : 'Shutter speed kamera HP (Otomatis tepat: ±1/(2×fps), tanpa kedip lampu)', disabled: !po, onchange: () => L.camControl(inp, 'camopt', { shutter: ss.value }) }, SS.map(([v, l]) => h('option', { value: v, selected: po && v === po.shutter }, l)));
      const pz = KM.nengine && KM.nengine.kPauses ? KM.nengine.kPauses(inp) : 0;
      const ex = peer && peer.info ? [peer.info.shutter ? peer.info.shutter + (peer.info.iso ? ' ISO ' + peer.info.iso : '') : '',
        wf && wf.rssi ? '📶 ' + wf.rssi + ' dBm' + (wf.freq ? ' ' + (wf.freq >= 4900 ? '5 GHz' : '2,4 GHz') : '') + (wf.lock ? ' ⚡' : '') : wf && wf.lock ? '⚡ penguat Wi-Fi' : '',
        peer.info.hitch ? 'HP tersendat ' + peer.info.hitch + '×/mnt' : '', pz ? '⏸ ' + pz + '× tersendat/mnt (jaringan)' : '', fpsHint(peer.info),
        !peer.info.app ? '⚠ halaman kamera HP versi lama — perbarui aplikasi KLM di HP (perbaikan kedip/kecerahan)' : ''].filter(Boolean).join(' • ') : '';
      return fold('cam-' + inp.id, KM.inputNum(inp) + '. ' + inp.title, {
        cls: 'camq' + (tl === 'program' ? '.pgm' : tl === 'preview' ? '.pvw' : ''),
        badge: h('span.pill' + (peer ? '.ok' : '.warn'), peer ? 'Terhubung' : 'Slot ' + o.slot + ' menunggu'),
        tools: [tool('PVW', 'Ke Preview', () => KM.engine.setPreview(inp.id), tl === 'preview' ? '.pri' : ''), tool('CUT', 'Cut ke Program', () => KM.engine.cut(inp.id), tl === 'program' ? '.red' : '')]
      },
        peer ? h('p.muted.cinfo', (peer.net ? '🌐 ' : '') + (peer.name || peer.ip) + (peer.info ? ` • ${peer.info.w}×${peer.info.h} @${peer.info.fps}${peer.info.want ? '/' + peer.info.want : ''}fps` + (peer.info.fpsLock ? ' 🔒' : '') + (peer.info.want && peer.info.fps < peer.info.want * 0.85 ? (peer.info.limit === 'cpu' ? ' (HP berat)' : peer.info.limit === 'bandwidth' ? ' (WiFi lemah)' : peer.info.capFps && peer.info.capFps < peer.info.want * 0.85 ? ' (kamera HP lambat)' : '') : '') + (peer.info.facing ? ' • ' + (peer.info.facing === 'user' ? 'kamera depan' : 'kamera belakang') : '') + (peer.info.rtt ? ' • ' + peer.info.rtt + ' ms' : '') + (peer.info.loss ? ' • hilang ' + peer.info.loss + '%' : '') : '') + (peer.info && peer.info.battery != null ? ' • 🔋 ' + peer.info.battery + '%' : '')) : h('p.muted.cinfo', 'Buka KLMCAM di HP lalu pilih slot ' + o.slot + '.'),
        h('div.bgrid',
          h('button.btn.sm', { onclick: () => L.camControl(inp, 'switch'), title: 'Ganti kamera depan/belakang' + (L.camFacing(inp) ? ' (sekarang: ' + (L.camFacing(inp) === 'user' ? 'depan' : 'belakang') + ')' : '') }, '🔄 ' + (L.camFacing(inp) === 'user' ? 'Ke belakang' : L.camFacing(inp) === 'environment' ? 'Ke depan' : 'Balik')),
          h('button.btn.sm' + (inp.rt.torch ? '.pri' : ''), { onclick: () => { inp.rt.torch = !inp.rt.torch; L.camControl(inp, 'torch', inp.rt.torch); renderPhone(); }, title: 'Senter' }, '🔦 Senter'),
          h('button.btn.sm', { onclick: () => L.camControl(inp, 'focus', 'auto'), title: 'Fokus otomatis' }, '🎯 Fokus'),
          h('button.btn.sm', { onclick: () => L.restartCam(inp), title: 'Sambung ulang' }, '↻ Ulang'),
          h('button.btn.sm', { onclick: () => KM.dialogs.inputSettings(inp), title: 'Pengaturan lengkap' }, '⚙ Atur'),
          peer && KM.talk ? KM.talk.button(inp.id, 'Bicara') : null),
        h('div.kv2', h('span.muted', 'Zoom'), h('div.row', z, zv), h('span.muted', 'Kualitas'), q, h('span.muted', 'Shutter'), ss, h('span.muted', 'Penguat Wi-Fi'), wb, h('span.muted', 'Ringan otomatis'), al),
        ex ? h('p.muted.cinfo', ex) : null);
    };
    box.replaceChildren(h('div.sidep.utcq',
      phead('phone', 'KLMCAM', cams.length + ' kamera • ' + on + ' terhubung', h('div.row.ptools', on && KM.talk ? KM.talk.button('all', 'Bicara semua') : null, h('button.btn.pri', { onclick: () => KM.dialogs.addInput('klmcam') }, KI.el('plus'), 'Kamera'))),
      ...cams.map(card),
      fold('cam-connect', '📱 Hubungkan HP (scan QR, Wi-Fi sama)', { open: !on, wide: true },
        h('div.qrrow', KM.dialogs.qr(u.cam || u.hp || ''), h('div.grow',
          h('p', 'Kamera langsung (HTTPS):'), ...urls.map((x) => h('div.urlbox', x.cam)),
          h('p', 'Menu HP:'), ...urls.map((x) => h('div.urlbox', x.hp)),
          h('p.muted', 'Atau aplikasi KLM .apk → mode Kamera → IP: ' + urls.map((x) => x.ip).join(' / ') + ' • pilih slot yang sama.')))),
      netFold()));
  }
  // KLMCAM lewat internet: HP di WiFi lain / data seluler
  function netFold() {
    const L = KM.link, c = L.netCfg(), N = L.net, on = !!c.on;
    const copy = async (t, w) => { try { await navigator.clipboard.writeText(t); KM.toast(w + ' disalin', 'ok'); } catch (e) { KM.toast('Gagal menyalin', 'err'); } };
    const nNet = [...L.peers.values()].filter((p) => p.net).length;
    const link = L.netLink();
    const tr = c.turn;
    return fold('cam-net', '🌐 HP di jaringan lain (internet)', { wide: true, badge: on ? h('span.pill' + (N.online ? '.ok' : '.warn'), N.online ? (nNet ? nNet + ' HP' : 'siap') : N.starting ? 'menyambung…' : 'offline') : null,
      tools: [tool(on ? 'Matikan' : 'Aktifkan', 'Terima KLMCAM dari WiFi lain / data seluler', async () => { await L.netToggle(!on); renderPhone(); }, on ? '' : '.pri')] },
      !on ? h('p.muted', 'Aktifkan agar HP yang tidak satu WiFi (WiFi lain, hotspot, data seluler 4G/5G) bisa menjadi kamera. Video tetap dikirim langsung HP → PC; hanya proses penyambungan yang lewat internet (terenkripsi dengan kode di bawah).')
        : h('div',
          h('div.qrrow', KM.dialogs.qr(link), h('div.grow',
            h('p', 'Kode internet:'), h('div.urlbox', { style: { letterSpacing: '3px', fontWeight: '800', fontSize: '15px' } }, c.room || '…'),
            h('div.bgrid', h('button.btn.sm', { onclick: () => copy(c.room, 'Kode') }, KI.el('copy'), 'Salin kode'), h('button.btn.sm', { onclick: () => copy(link, 'Tautan') }, KI.el('link'), 'Salin tautan'),
              h('button.btn.sm', { title: 'Buat kode baru (HP lama harus memakai kode baru)', onclick: async () => { c.room = KLMNet.newRoom(); KM.saveSettings(); await L.netStart(); renderPhone(); } }, KI.el('refresh'), 'Kode baru')),
            h('p.muted', 'Di HP: aplikasi KLM (.apk) → Kamera → ⚙ → isi "Kode internet", atau scan QR / buka tautan di Chrome. Pilih slot yang sama dengan input KLMCAM.'))),
          h('p.muted.cinfo', 'Jalur sinyal: ' + N.online + ' dari ' + KLMNet.BROKERS.length + ' tersambung' + (N.err ? ' • ' + N.err : '')),
          h('details', { open: !!tr.url }, h('summary', { style: { cursor: 'pointer', color: 'var(--tx2)', fontWeight: '600' } }, 'Server TURN (bila sambungan langsung diblokir)'),
            h('p.muted', 'Sebagian jaringan seluler / kantor memblokir sambungan langsung. Isi server TURN milik sendiri atau sewaan agar tetap tersambung (video lewat server itu).'),
            h('div.kv2', h('span.muted', 'URL'), h('input', { value: tr.url, placeholder: 'turn:host:3478', onchange: (e) => { tr.url = e.target.value.trim(); KM.saveSettings(); } }),
              h('span.muted', 'User'), h('input', { value: tr.user, onchange: (e) => { tr.user = e.target.value.trim(); KM.saveSettings(); } }),
              h('span.muted', 'Sandi'), h('input', { type: 'password', value: tr.pass, autocomplete: 'off', onchange: (e) => { tr.pass = e.target.value; KM.saveSettings(); } })))));
  }

  // =================== PLAYLIST ===================
  function renderPlaylist() {
    const PL = KM.playlist, { sel } = H(), box = KM.$('#dock-playlist');
    const opts = S.inputs.map((i) => [i.id, KM.inputNum(i) + '. ' + i.title]);
    box.replaceChildren(
      h('div.sec', h('div.row',
        h('button.btn' + (PL.running ? '.red' : '.green'), { onclick: () => { PL.running ? PL.stop() : PL.start(); renderPlaylist(); } }, PL.running ? '■ Stop' : '▶ Mulai'),
        h('button.btn', { onclick: () => PL.prev() }, '⏮'), h('button.btn', { onclick: () => PL.next() }, '⏭'),
        sel(Object.entries(KM.engine.TRANSITIONS).filter(([k]) => !k.startsWith('stinger')), PL.type, (v) => { PL.type = v; }),
        h('input', { type: 'number', value: PL.dur, step: 100, style: { width: '70px' }, title: 'Durasi transisi (ms)', onchange: (e) => { PL.dur = +e.target.value; } }),
        H().chk('Ulang', PL.loop, (v) => { PL.loop = v; }))),
      h('div.sec', h('h4', 'Urutan (' + PL.items.length + ')'),
        h('div.list', PL.items.map((it, i) => h('div.li' + (i === PL.idx && PL.running ? '.on' : ''),
          h('b', String(i + 1)),
          sel(opts, it.inputId, (v) => { it.inputId = v; }),
          h('input', { type: 'number', value: it.dur, min: 0, style: { width: '62px' }, title: 'Durasi detik (0 = sampai video selesai)', onchange: (e) => { it.dur = +e.target.value; } }),
          h('span.muted', 'dtk'),
          h('button.btn.sm', { onclick: () => { if (i > 0) { [PL.items[i - 1], PL.items[i]] = [PL.items[i], PL.items[i - 1]]; renderPlaylist(); } } }, '↑'),
          h('button.btn.sm', { onclick: () => PL.goto(i) }, '▶'),
          h('button.btn.sm', { onclick: () => { PL.removeAt(i); renderPlaylist(); } }, '✕')))),
        h('div.row', { style: { marginTop: '8px' } }, h('button.btn.pri', { onclick: () => { if (S.previewId) { const pv = KM.getInput(S.previewId); PL.add(S.previewId, KM.inputs.isPlayable(pv) ? 0 : 10); renderPlaylist(); } } }, '＋ Tambah input preview'),
          h('span.muted', 'Durasi 0 = video diputar sampai habis.'))));
  }

  // =================== SKRIP ===================
  function renderScripts() {
    const box = KM.$('#dock-script'), SC = KM.script, list = SC.list();
    const save = () => KM.saveSettings();
    box.replaceChildren(
      h('div.sec', h('div.row', h('button.btn.pri', { onclick: () => { list.push({ id: KM.uid(), name: 'Skrip ' + (list.length + 1), code: SC.sample }); save(); renderScripts(); } }, '＋ Skrip baru'),
        h('button.btn.red', { onclick: () => SC.stopAll() }, '■ Stop semua'),
        h('span.muted', 'JavaScript. Jalankan via tombol, shortcut, trigger, Stream Deck (ScriptStart).'))),
      ...list.map((s) => {
        const run = SC.running.has(s.id);
        const ta = h('textarea', { rows: 8, value: s.code, spellcheck: false, style: { width: '100%', font: '12px Consolas, monospace' }, onchange: () => { s.code = ta.value; save(); } });
        return h('div.sec', h('div.row',
          h('input.grow', { value: s.name, onchange: (e) => { s.name = e.target.value; save(); } }),
          run ? h('button.btn.red', { onclick: () => SC.stop(s.id) }, '■ Stop') : h('button.btn.green', { onclick: () => { s.code = ta.value; save(); SC.run(s.id); } }, '▶ Jalankan'),
          h('button.btn.sm', { onclick: async () => { if (await KM.ui.confirm('Hapus skrip "' + s.name + '"?', 'Hapus')) { KM.settings.scripts = list.filter((x) => x !== s); save(); renderScripts(); } } }, '🗑')),
          ta, s.log ? h('pre', { style: { margin: '6px 0 0', maxHeight: '90px', overflow: 'auto', fontSize: '11px', color: 'var(--tx2)', userSelect: 'text' } }, s.log) : null);
      }));
  }
  KM.on('script-log', () => { if (DK.cur === 'script') renderScripts(); });

  // =================== UTC ACARA (muncul bila ada input UTC Acara) ===================
  let tkDraft = null, acPending = false;
  const typingIn = (box) => { const a = document.activeElement; return a && box.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== 'range' && a.type !== 'checkbox'; };
  function renderAcara() {
    const box = KM.$('#dock-acara'), U = KM.utc, st = U.status || {}, vis = st.visible || {};
    let spv = null;
    if (typingIn(box)) { acPending = true; return; } // jangan ganggu yang sedang mengetik
    acPending = false;
    const run = async (cmd, target, extra) => { const r = await U.cmd(cmd, target, extra); if (!r.ok) KM.toast(r.msg || 'Gagal', 'warn'); return r; };
    const TI = { lt: 'rect', tt: 'title', tk: 'type', bug: 'image', loc: 'target', soc: 'share' };
    const tg = (k, label) => h('button.tg' + (vis[k] ? '.on' : ''), { title: (vis[k] ? 'Sembunyikan ' : 'Tampilkan ') + label, onclick: () => run('toggle', k) }, KI.el(TI[k]), h('span', label));
    // isian grafis = daftar lipat 1 baris (tertutup bawaan); tampil/sembunyi lewat tombol grafis di kanan
    const items = (k, list, actId, lbl, nameOf) => list && list.length ? fold('acd-' + k, lbl + ' (' + list.length + ')', {
      open: false, badge: badge(vis[k]),
      tools: [tool(KI.el('chev-left'), 'Sebelumnya', () => run('prev', k, { show: true })), tool(KI.el('chev-right'), 'Berikutnya', () => run('next', k, { show: true }))]
    }, h('div.items', list.map((x, i) => { // klik = tampilkan, klik lagi item yang sedang tampil = sembunyikan
      const live = x.id === actId && vis[k];
      return h('button.btn.sm' + (x.id === actId ? '.act' : '') + (live ? '.live' : ''), { title: [x.label, nameOf(x)].filter(Boolean).join(' • ') + (live ? ' — SEDANG TAMPIL • klik untuk menyembunyikan' : ' — klik untuk menampilkan (klik lagi untuk menyembunyikan)'),
        onclick: () => (live ? run('hide', k) : run('select', k, { name: String(i + 1) })) }, h('b', String(i + 1)), h('span', nameOf(x) || x.label || '—'), live ? h('i.onair', 'TAMPIL') : null);
    }))) : null;
    // ---- running text: judul + banyak baris ----
    if (st.tk && (!tkDraft || !tkDraft.dirty)) tkDraft = { dirty: false, badge: st.tk.badge, speed: st.tk.speed, items: st.tk.items.map((x) => Object.assign({}, x)) };
    const saveBar = h('div.row.tksave');
    const dirty = () => { if (tkDraft) { tkDraft.dirty = true; saveBar.classList.add('dirty'); } };
    const saveTk = async (show) => {
      const r = await run('tkset', '', { items: tkDraft.items, badge: tkDraft.badge, speed: tkDraft.speed, show: show ? true : undefined });
      if (r && r.ok) { tkDraft.dirty = false; KM.toast(show ? 'Running text disimpan & ditampilkan' : 'Running text disimpan', 'ok'); renderAcara(); }
    };
    saveBar.append(h('button.btn.pri', { onclick: () => saveTk(true), title: 'Simpan lalu tampilkan running text' }, KI.el('play'), 'Simpan & Tampilkan'),
      h('button.btn', { onclick: () => saveTk(false) }, KI.el('save'), 'Simpan'),
      h('button.btn', { title: 'Batalkan perubahan', onclick: () => { tkDraft = null; renderAcara(); } }, 'Batal'));
    if (tkDraft && tkDraft.dirty) saveBar.classList.add('dirty');
    const tkSec = tkDraft ? fold('acd-tk', 'Running Text', { open: false, cls: 'tkq', badge: badge(vis.tk),
      tools: [tool(vis.tk ? 'Sembunyikan' : 'Tampilkan', 'Tampil / sembunyi running text', () => run('toggle', 'tk'), vis.tk ? '.red' : '.pri')] },
      h('div.kv2', h('span.muted', 'Label kiri'), h('input', { value: tkDraft.badge || '', placeholder: 'INFO', oninput: (e) => { tkDraft.badge = e.target.value; dirty(); } }),
        h('span.muted', 'Kecepatan'), h('div.row', h('input', { type: 'range', min: 30, max: 400, step: 5, value: tkDraft.speed || 120, oninput: (e) => { tkDraft.speed = +e.target.value; dirty(); spv.textContent = e.target.value + ' px/s'; } }), spv = h('span.muted.zv', (tkDraft.speed || 120) + ' px/s'))),
      h('div.tkl', tkDraft.items.map((it, i) => h('div.tki' + (it.on ? '' : '.off'),
        h('div.row', h('input', { type: 'checkbox', checked: it.on, title: 'Ikut berjalan', onchange: (e) => { it.on = e.target.checked; dirty(); e.target.closest('.tki').classList.toggle('off', !it.on); } }),
          h('input.ttl', { value: it.title || '', placeholder: 'Judul pesan ' + (i + 1) + ' (opsional)', oninput: (e) => { it.title = e.target.value; dirty(); } }),
          h('button.btn.sm', { title: 'Naik', disabled: i === 0, onclick: () => { tkDraft.items.splice(i - 1, 0, tkDraft.items.splice(i, 1)[0]); dirty(); renderAcara(); } }, '↑'),
          h('button.btn.sm', { title: 'Hapus pesan', onclick: () => { tkDraft.items.splice(i, 1); dirty(); renderAcara(); } }, '✕')),
        h('textarea', { rows: Math.min(6, Math.max(2, String(it.text || '').split('\n').length)), value: it.text || '', placeholder: 'Isi teks — boleh banyak baris (Enter = baris baru, tiap baris berjalan berurutan)', oninput: (e) => { it.text = e.target.value; dirty(); } })))),
      h('div.row.tkadd', h('button.btn.sm', { onclick: () => { tkDraft.items.push({ title: '', text: '', on: true }); dirty(); renderAcara(); } }, KI.el('plus'), 'Tambah pesan')),
      saveBar) : null;
    const oc = st.oc, ocOn = (k) => !!(oc && oc.kind === k && !oc.done); // sedang diputar (belum selesai)
    const ocb = (k, label, ic) => h('button.tg' + (ocOn(k) ? '.on' : ''), { title: ocOn(k) ? 'Klik lagi untuk menghentikan ' + k : 'Putar ' + k, onclick: () => run(ocOn(k) ? 'ocoff' : k) }, KI.el(ocOn(k) ? 'x' : ic), h('span', label));
    // kiri: isian grafis (daftar lipat 1 baris) • kanan: Panel lengkap + tombol grafis 3 kolom.
    // ON AIR ada di bilah bawah (tombol UTC ACARA), nama tab sudah "UTC Acara" → kepala panel tidak diulang.
    box.replaceChildren(h('div.sidep.utcq.acq',
      U.avail && U.started && U.status ? null : h('div.live.wide', { innerHTML: U.liveInfo() }), // status hanya bila ada yang perlu diketahui
      h('div.acl',
        items('lt', st.lists && st.lists.lt, st.activeId && st.activeId.lt, 'Lower Third', (x) => x.name),
        items('tt', st.lists && st.lists.tt, st.activeId && st.activeId.tt, 'Title', (x) => x.title),
        tkSec,
        items('loc', st.ll && st.ll.loc, st.activeId && st.activeId.loc, 'Lokasi', (x) => x.place),
        items('soc', st.ll && st.ll.soc, st.activeId && st.activeId.soc, 'Sosial Media', (x) => x.label + (x.handle ? ' • ' + x.handle : ''))),
      h('div.acr',
        h('button.btn.pri.acpanel', { onclick: () => KM.ui.utcPanel(true, 'acara'), title: 'Panel lengkap: atur, edit, simpan, tambah & ubah (F9)' }, KI.el('clapper'), 'Panel lengkap'),
        h('div.tg3', tg('lt', 'Lower Third'), tg('tt', 'Title'), tg('tk', 'Running Text'), tg('bug', 'Logo'), tg('loc', 'Lokasi'), tg('soc', 'Sosmed'),
          ocb('opening', 'Opening', 'play'), ocb('closing', 'Closing', 'moon')))));
  }
  KM.$('#dock-acara') && KM.$('#dock-acara').addEventListener('focusout', () => setTimeout(() => { if (acPending && DK.cur === 'acara') renderAcara(); }, 120));

  // =================== UTC SCORE (muncul bila ada input UTC Score) ===================
  function renderScore() {
    const box = KM.$('#dock-score'), SC = KM.score, st = SC.status;
    if (typingIn(box)) return;
    const c = (cmd, label, title, cls) => h('button.btn.sm' + (cls || ''), { title: title || '', onclick: async () => { const r = await SC.cmd(cmd); if (!r.ok) KM.toast(/belum dibuka/.test(r.msg) ? 'Panel UTC Score sedang dimuat… coba lagi sebentar' : 'UTC Score: ' + r.msg, 'warn'); } }, label);
    const SPN = { football: 'Sepak Bola', futsal: 'Futsal', volleyball: 'Bola Voli', basketball: 'Bola Basket', badminton: 'Bulu Tangkis' };
    if (!st || !st.port) { box.replaceChildren(h('div.sidep.utcq', h('p.muted.wide', 'Menyalakan scoreboard…'))); return; }
    const sp = st.sport || 'football', sc = st.score || [0, 0], fo = st.fouls || [0, 0], to = st.to || [0, 0], cd = st.cards || [{}, {}];
    const rally = sp === 'volleyball' || sp === 'badminton', ball = sp === 'football' || sp === 'futsal';
    const spSel = h('select', { title: 'Cabang olahraga', onchange: () => SC.cmd('sport-' + spSel.value) }, Object.entries(SPN).map(([k, n]) => h('option', { value: k, selected: k === sp }, n)));
    const team = (i) => h('div.tm', h('i', { style: { background: (i ? st.awayColor : st.homeColor) || (i ? '#1D5FD1' : '#D62839') } }), h('b', i ? st.away : st.home));
    const side = (k, i) => h('div.col',
      c(k + '+1', '+1', 'Tambah skor ' + (i ? st.away : st.home), '.pri.big'),
      sp === 'basketball' ? h('div.row', c(k + '+2', '+2', 'Dua angka'), c(k + '+3', '+3', 'Tiga angka')) : null,
      c(k + '-1', '−1', 'Kurangi skor'));
    const pair = (lbl, kh, ka, th, ta) => [h('span.muted', lbl), h('div.row', c(kh, th)), h('div.row', c(ka, ta))];
    box.replaceChildren(h('div.sidep.utcq.scoreq',
      // ON AIR ada di bilah bawah (tombol UTC SCORE), nama tab sudah "UTC Score" → tanpa kepala panel
      h('div.prow.wide', spSel, h('button.btn.pri', { onclick: () => KM.ui.utcPanel(true, 'score'), title: 'Panel lengkap: tim, logo, warna, aturan, turnamen, preset (F9)' }, KI.el('trophy'), 'Panel lengkap'),
        h('button.btn', { title: 'Layar arena / videotron (monitor ke-2)', onclick: () => window.open(SC.url('/arena'), 'klm_score_arena') }, KI.el('monitor'))),
      h('div.sec.sbcard',
        h('div.sbx', team(0), h('div.scr', h('span.n', String(sc[0])), h('span.d', ':'), h('span.n', String(sc[1]))), team(1)),
        h('div.sbm', h('span', st.periodText || ((rally ? 'Set ' : 'Babak ') + st.period)), st.clockText ? h('b' + (st.running ? '.run' : ''), st.clockText) : null, h('span.grow'), st.visible ? h('span.pill.ok', 'PAPAN TAMPIL') : h('span.pill', 'papan tersembunyi')),
        h('div.sides', side('home', 0), side('away', 1))),
      fold('sc-clock', rally ? 'Set & servis' : 'Jam pertandingan', {},
        h('div.bgrid',
          rally ? null : c('clock', st.running ? '⏸ Jeda jam' : '▶ Mulai jam', 'Mulai / hentikan jam', st.running ? '.red' : '.pri'),
          rally ? null : c('reset', '⟲ Reset jam', 'Reset jam babak ini'),
          rally ? null : c('clock-1', '−1 dtk'), rally ? null : c('clock+1', '+1 dtk'),
          c('prev', rally ? 'Set −' : 'Babak −', 'Babak / set sebelumnya'), c('next', rally ? 'Set +' : 'Babak +', 'Babak / set berikutnya'),
          sp === 'football' ? c('added+1', '+1 mnt tambahan', 'Tambah waktu tambahan') : null,
          sp === 'basketball' ? c('shot24', 'Shot 24') : null, sp === 'basketball' ? c('shot14', 'Shot 14') : null, sp === 'basketball' ? c('poss', 'Possession ⇄') : null,
          rally ? c('serve-home', 'Servis ' + st.home) : null, rally ? c('serve-away', 'Servis ' + st.away) : null)),
      rally ? null : fold('sc-foul', 'Foul, kartu & timeout', {},
        h('div.ftab', h('span'), h('b', st.home), h('b', st.away),
          h('span.muted', 'Foul'), h('div.row', c('foul-home', '+ (' + (fo[0] || 0) + ')'), c('foul-home-', '−')), h('div.row', c('foul-away', '+ (' + (fo[1] || 0) + ')'), c('foul-away-', '−')),
          ball ? pair('Kuning', 'yellow-home', 'yellow-away', '🟨 +' + ((cd[0] && cd[0].y) || 0), '🟨 +' + ((cd[1] && cd[1].y) || 0)) : null,
          ball ? pair('Merah', 'red-home', 'red-away', '🟥 +' + ((cd[0] && cd[0].r) || 0), '🟥 +' + ((cd[1] && cd[1].r) || 0)) : null,
          sp !== 'football' ? pair('Timeout', 'to-home', 'to-away', '+ (' + (to[0] || 0) + ')', '+ (' + (to[1] || 0) + ')') : null,
          ball ? pair('Ganti pemain', 'sub-home', 'sub-away', '⇄', '⇄') : null)),
      fold('sc-view', 'Tampilan', { wide: true },
        h('div.bgrid',
          c('overlay', st.visible ? 'Sembunyikan papan' : 'Tampilkan papan', 'Papan skor di overlay', st.visible ? '.red' : '.pri'),
          c('lower', (st.lower ? '■ ' : '') + 'Lower', 'Lower third scoreboard'), c('ticker', (st.ticker ? '■ ' : '') + 'Ticker', 'Running text scoreboard'),
          rally ? null : c('goalpopup-home', 'GOL ' + st.home, 'Popup gol tuan rumah'), rally ? null : c('goalpopup-away', 'GOL ' + st.away, 'Popup gol tamu'),
          c('scorepopup', 'Popup skor'), c('clearpopup', 'Tutup popup'),
          c('swap', '⇄ Tukar sisi', 'Tukar posisi tim'), c('undo', '↶ Undo', 'Batalkan langkah terakhir')))));
  }

  KM.on('change', (w) => {
    if (w === 'utc' && DK.cur === 'acara') { clearTimeout(renderAcara.t); renderAcara.t = setTimeout(() => later('acara', renderAcara), 60); }
    if (w === 'score' && DK.cur === 'score') { clearTimeout(renderScore.t); renderScore.t = setTimeout(() => later('score', renderScore), 80); }
    if ((w === 'inputs' || w === 'input' || w === 'tally' || w === 'preview' || w === 'program') && DK.cur === 'phone') { clearTimeout(renderPhone.t); renderPhone.t = setTimeout(() => later('phone', renderPhone), 120); }
  });

  const R = { acara: renderAcara, score: renderScore, ptz: () => KM.ptz.render(KM.$('#dock-ptz')), script: renderScripts, audio: renderAudio, title: renderTitle, replay: renderReplay, phone: renderPhone, playlist: renderPlaylist };
  DK.render = function (tab) { DK.cur = tab; try { R[tab](); } catch (e) { console.error('dock', e); } };
  DK.register = (tab, fn) => { R[tab] = fn; };
  DK.ui = { fold, tool, badge, phead };
  let t;
  KM.on('change', (w) => {
    if (w === 'tbar' || w === 'audio-vol') return;
    clearTimeout(t);
    t = setTimeout(() => {
      const c = DK.cur;
      if (c === 'audio' && (w === 'audio' || w === 'inputs' || w === 'input')) later('audio', renderAudio);
      else if (c === 'title' && (w === 'inputs' || w === 'overlay')) later('title', renderTitle);
      else if (c === 'replay' && w === 'replay') later('replay', renderReplay);
      else if (c === 'phone' && (w === 'peers' || w === 'link' || w === 'inputs')) later('phone', renderPhone);
      else if (c === 'playlist' && (w === 'playlist' || w === 'inputs')) later('playlist', renderPlaylist);
      else if (c === 'ptz' && w === 'inputs') later('ptz', R.ptz);
      else if (c === 'script' && (w === 'script' || w === 'settings')) later('script', renderScripts);
    }, 120);
  });
})(window.KM);
