/* KLM - Komentar Live: ambil komentar penonton YouTube (Live Chat API) & Facebook (Graph API) selama siaran,
   lalu tampilkan satu komentar di layar dengan satu klik (grafis "Komentar Live" lewat Overlay — ikut ke Program,
   rekaman, streaming, output vertikal, dan mesin native).
   Sumber otomatis: siaran yang dibuat lewat akun mode API di panel Live. Bisa juga tempel link live YouTube /
   ID video live Facebook secara manual (tetap butuh satu akun YouTube/Facebook yang terhubung API). */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const C = KM.chat = { items: [], srcs: new Map(), on: false, shownId: null, listEl: null };
  const MAX = 400;
  const cfg = () => { const st = KM.settings; const c = st.chat || (st.chat = {}); if (c.ovl == null) c.ovl = 3; if (c.dur == null) c.dur = 12; if (c.theme == null) c.theme = 'hitam'; if (!Array.isArray(c.manual)) c.manual = []; return c; };
  C.cfg = cfg;

  /** link / ID → sumber */
  C.parse = function (txt) {
    txt = String(txt || '').trim(); if (!txt) return null;
    let m = /(?:youtube\.com\/(?:watch\?v=|live\/|shorts\/)|youtu\.be\/)([\w-]{11})/.exec(txt);
    if (m) return { kind: 'yt', video: m[1] };
    if (/^[\w-]{11}$/.test(txt)) return { kind: 'yt', video: txt };
    m = /facebook\.com\/.*?(?:videos\/|v=)(\d{6,})/.exec(txt) || /^(\d{6,})$/.exec(txt);
    if (m) return { kind: 'fb', video: m[1] };
    return null;
  };
  const key = (s) => s.kind + ':' + s.video;
  /** daftar sumber yang dipantau: siaran API yang sedang berjalan + sumber manual */
  function wanted() {
    const out = [];
    const ses = KM.live && KM.live.session;
    if (ses && ses.refs) for (const r of ses.refs) if (r.ref && r.ref.id) out.push({ kind: r.ref.kind, video: r.ref.id, accId: r.accId, auto: true });
    for (const m of cfg().manual) out.push(Object.assign({}, m));
    return out;
  }

  function add(src, list) {
    let n = 0;
    for (const it of list) {
      const id = src.kind + ':' + it.id;
      if (C.items.some((x) => x.id === id)) continue;
      C.items.push({ id, plat: src.kind === 'fb' ? 'facebook' : 'youtube', name: it.name, text: it.text, t: it.t || Date.now(), extra: it.extra || '', mod: it.mod });
      n++;
    }
    if (C.items.length > MAX) C.items.splice(0, C.items.length - MAX);
    if (n) { C.items.sort((a, b) => a.t - b.t); KM.emit('chat', n); }
  }
  async function poll(k) {
    const s = C.srcs.get(k); if (!s || !C.on) return;
    let wait = 8000;
    try {
      const r = await window.klm.invoke('live:chat', { kind: s.kind, video: s.video, accId: s.accId }, s.cursor);
      if (!C.srcs.has(k)) return;
      if (r.ok) { s.cursor = r.cursor; s.err = ''; s.title = r.title || s.title; s.ok = true; add(s, r.items || []); wait = r.wait || wait; }
      else { s.err = r.error; s.ok = false; wait = /tidak sedang live/.test(r.error) ? 20000 : 15000; }
    } catch (e) { s.err = e.message; wait = 15000; }
    upd();
    if (C.on && C.srcs.has(k)) s.timer = setTimeout(() => poll(k), wait);
  }
  /** samakan daftar sumber yang dipantau dengan yang diinginkan */
  function sync() {
    const want = C.on ? wanted() : [];
    const wk = new Set(want.map(key));
    for (const [k, s] of C.srcs) if (!wk.has(k)) { clearTimeout(s.timer); C.srcs.delete(k); }
    for (const w of want) { const k = key(w); if (!C.srcs.has(k)) { C.srcs.set(k, Object.assign(w, { cursor: null, err: '', ok: false })); poll(k); } }
    upd();
  }
  C.start = function () {
    if (!KM.isElectron) { KM.toast('Komentar live butuh versi PC (.exe) dengan akun YouTube/Facebook mode API', 'warn', 5000); return; }
    C.on = true; sync();
    if (!C.srcs.size) KM.toast('Belum ada sumber: mulai live lewat akun mode API, atau tempel link live YouTube / ID video Facebook', 'warn', 6000);
  };
  C.stop = function () { C.on = false; sync(); };
  KM.on('change', (w) => { if ((w === 'live' || w === 'stream') && C.on) sync(); });

  // ---------- tampil di layar ----------
  function chatInput() {
    let inp = S.inputs.find((i) => i.type === 'title' && i.opts && i.opts.template === 'live-komentar');
    if (!inp) {
      inp = KM.inputs.create('title', { title: 'Komentar Live', opts: { template: 'live-komentar', theme: cfg().theme, fields: {} } });
      KM.toast('Input "Komentar Live" dibuat — gaya & tema bisa diubah di pengaturan input itu', 'info', 4000);
    }
    return inp;
  }
  let hideT = null;
  C.show = function (id) {
    const it = C.items.find((x) => x.id === id); if (!it) return;
    const inp = chatInput(), f = inp.opts.fields, n = KM.clamp(+cfg().ovl || 0, 0, 3);
    const ch = S.overlays[n], wasOn = ch && ch.inputId === inp.id && (ch.phase === 'in' || ch.phase === 'on');
    Object.assign(f, { nama: it.name, pesan: it.text, plat: it.plat, extra: it.extra || '' });
    KM.changed('title');
    if (wasOn) KM.titles.animIn(inp); else KM.engine.overlay(n, inp.id, 'in');
    C.shownId = id; it.shown = true;
    clearTimeout(hideT);
    const d = +cfg().dur; if (d > 0) hideT = setTimeout(() => C.hide(), d * 1000);
    upd();
  };
  C.hide = function () {
    clearTimeout(hideT);
    const inp = S.inputs.find((i) => i.type === 'title' && i.opts && i.opts.template === 'live-komentar');
    if (inp) S.overlays.forEach((o, i) => { if (o.inputId === inp.id && o.phase !== 'off') KM.engine.overlay(i, inp.id, 'out'); });
    C.shownId = null; upd();
  };
  C.isShowing = () => { const inp = S.inputs.find((i) => i.type === 'title' && i.opts && i.opts.template === 'live-komentar'); return !!(inp && S.overlays.some((o) => o.inputId === inp.id && (o.phase === 'in' || o.phase === 'on'))); };

  // ---------- panel (dipasang di tab Live) ----------
  let root = null, srcBox = null, list = null, head = null;
  const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + ' dtk' : s < 3600 ? Math.floor(s / 60) + ' mnt' : Math.floor(s / 3600) + ' jam'; };
  function row(it) {
    const r = h('div.cm' + (it.id === C.shownId ? '.on' : '') + (it.shown ? '.was' : ''), { 'data-id': it.id },
      h('i.cav', { style: { background: 'hsl(' + ([...it.name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 0) % 360) + ',55%,42%)' } }, (it.name.match(/\S+/g) || ['?']).slice(0, 2).map((x) => x[0]).join('').toUpperCase()),
      h('div.cbody', h('div.chd', h('i.cpl.' + it.plat), h('b', it.name), it.extra ? h('span.cx', it.extra) : null, h('small', ago(it.t))), h('div.ctext', it.text)),
      h('button.btn.sm' + (it.id === C.shownId ? '.live' : ''), { title: it.id === C.shownId ? 'Sembunyikan dari layar' : 'Tampilkan di layar', onclick: () => (it.id === C.shownId ? C.hide() : C.show(it.id)) }, it.id === C.shownId ? 'Tayang' : 'Tampilkan'));
    return r;
  }
  function renderList() {
    if (!list) return;
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.replaceChildren(...(C.items.length ? C.items.slice(-120).map(row) : [h('div.cempty', C.on ? 'Menunggu komentar…' : 'Klik "Ambil komentar" saat live untuk memunculkan komentar penonton di sini.')]));
    if (atBottom) list.scrollTop = list.scrollHeight;
  }
  function upd() {
    if (!root) return;
    head.replaceChildren(
      h('button.btn.sm' + (C.on ? '.live' : '.pri'), { onclick: () => (C.on ? C.stop() : C.start()) }, KI.el(C.on ? 'stop' : 'play'), C.on ? 'Berhenti ambil' : 'Ambil komentar'),
      h('button.btn.sm', { disabled: !C.isShowing(), onclick: () => C.hide() }, KI.el('eye'), 'Sembunyikan'),
      h('span.grow'), h('span.muted', C.items.length ? C.items.length + ' komentar' : ''));
    srcBox.replaceChildren(...[...C.srcs.values()].map((s) => h('div.csrc' + (s.err ? '.err' : s.ok ? '.ok' : ''), h('i.cpl.' + (s.kind === 'fb' ? 'facebook' : 'youtube')), h('span', s.title || (s.kind === 'fb' ? 'Facebook ' : 'YouTube ') + s.video), h('small', s.err || (s.ok ? 'tersambung' : 'menyambung…')))),
      ...(!C.on && cfg().manual.length ? cfg().manual.map((m, i) => h('div.csrc', h('i.cpl.' + (m.kind === 'fb' ? 'facebook' : 'youtube')), h('span', (m.kind === 'fb' ? 'Facebook ' : 'YouTube ') + m.video), h('button.btn.sm', { title: 'Hapus sumber', onclick: () => { cfg().manual.splice(i, 1); KM.saveSettings(); upd(); } }, KI.el('x')))) : []));
    renderList();
  }
  KM.on('chat', () => renderList());
  setInterval(() => { if (root && root.isConnected && C.items.length) list.querySelectorAll('.chd small').forEach((el, i, all) => { const it = C.items[C.items.length - all.length + i]; if (it) el.textContent = ago(it.t); }); }, 15000);
  /** elemen panel (dibuat sekali, dipindah ke tab Live tiap render agar daftar & gulirannya tidak hilang) */
  C.panel = function () {
    if (root) { upd(); return root; }
    const c = cfg(), { sel } = KM.dialogs.helpers;
    head = h('div.row.chead'); srcBox = h('div.csrcs'); list = h('div.clist');
    const linkIn = h('input.grow', { placeholder: 'Link live YouTube / ID video live Facebook (opsional)', onkeydown: (e) => { if (e.key === 'Enter') addSrc(); } });
    const addSrc = () => { const s = C.parse(linkIn.value); if (!s) return KM.toast('Link tidak dikenali — contoh: https://youtube.com/live/xxxxxxxxxxx atau ID video Facebook', 'warn', 5000); if (!c.manual.some((m) => key(m) === key(s))) c.manual.push(s); KM.saveSettings(); linkIn.value = ''; if (C.on) sync(); else upd(); };
    root = h('div.chatp', head, srcBox,
      h('div.row', linkIn, h('button.btn.sm', { onclick: addSrc }, KI.el('plus'), 'Sumber')),
      list,
      h('div.row.copt',
        h('label', 'Tampil di'), sel([0, 1, 2, 3].map((i) => [i, 'Overlay ' + (i + 1)]), c.ovl, (v) => { c.ovl = +v; KM.saveSettings(); }),
        h('label', 'Lama'), sel([[6, '6 dtk'], [10, '10 dtk'], [12, '12 dtk'], [20, '20 dtk'], [0, 'Sampai disembunyikan']], c.dur, (v) => { c.dur = +v; KM.saveSettings(); })),
      h('p.muted.note', 'YouTube: memakai kuota API Google (±4 jam live per hari dengan kuota gratis). Facebook: token Halaman perlu izin pages_read_engagement. TikTok & Instagram belum menyediakan API komentar.'));
    C.listEl = list;
    upd();
    return root;
  };
  // uji / demo: tambah komentar manual (mis. dari moderator)
  C.push = (name, text, plat) => add({ kind: plat === 'facebook' ? 'fb' : 'yt' }, [{ id: 'm' + Date.now() + Math.random().toString(36).slice(2, 6), name, text, t: Date.now() }]);
})(window.KM);
