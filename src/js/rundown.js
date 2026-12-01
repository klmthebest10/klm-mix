/* KLM - Rundown (susunan acara): daftar segmen berurutan — tiap segmen memilih input, transisi, grafis (overlay +
   teks title), durasi dengan hitung mundur, catatan untuk operator, dan opsi lanjut otomatis.
   Operator cukup menekan "Berikutnya" (tab Rundown, bilah atas, MIDI, atau fungsi API RundownNext).
   Segmen berikutnya otomatis disiapkan di Preview agar operator selalu tahu apa yang akan tayang. Disimpan ikut preset. */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const RD = KM.rundown = { cur: -1, t0: 0, running: false };
  const data = () => { const st = KM.settings; const r = st.rundown || (st.rundown = { items: [], cue: true }); if (!Array.isArray(r.items)) r.items = []; return r; };
  RD.data = data;
  const items = () => data().items;
  const save = () => { KM.saveSettings(); KM.changed('rundown'); };
  const newSeg = (o) => Object.assign({ id: KM.uid(), title: 'Segmen ' + (items().length + 1), input: '', trans: 0, gfxIn: '', gfxCh: 0, ta: '', tb: '', dur: 300, auto: false, note: '' }, o || {});
  RD.add = (o) => { const s = newSeg(o); items().push(s); save(); return s; };

  const fmt = (sec) => { const neg = sec < 0; sec = Math.abs(Math.round(sec)); const m = Math.floor(sec / 60), s = sec % 60; return (neg ? '+' : '') + (m >= 60 ? Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  RD.fmt = fmt;
  RD.elapsed = () => (RD.running ? (Date.now() - RD.t0) / 1000 : 0);
  RD.remain = () => { const s = items()[RD.cur]; return s && +s.dur > 0 ? +s.dur - RD.elapsed() : null; };

  function trOf(seg) {
    if (seg.trans === 'cut') return null;
    const t = KM.settings.transitions[+seg.trans || 0] || KM.settings.transitions[0];
    return t;
  }
  /** jalankan segmen ke-i */
  RD.go = function (i) {
    const L = items(); if (i < 0 || i >= L.length) return false;
    const prev = L[RD.cur], seg = L[i], E = KM.engine;
    // grafis segmen sebelumnya keluar bila segmen baru tidak memakainya
    if (prev && prev.gfxIn && KM.getInput(prev.gfxIn) && !(seg.gfxIn === prev.gfxIn && +seg.gfxCh === +prev.gfxCh)) {
      const ch = S.overlays[+prev.gfxCh]; if (ch && ch.inputId === prev.gfxIn && ch.phase !== 'off') E.overlay(+prev.gfxCh, prev.gfxIn, 'out');
    }
    // gambar utama
    let wait = 0;
    if (seg.input && KM.getInput(seg.input) && S.programId !== seg.input) {
      const t = trOf(seg);
      if (!t) E.cut(seg.input); else { E.transition(t.type, t.dur, seg.input); wait = (+t.dur || 0) + 150; }
    }
    // grafis: isi teks title lalu tampilkan
    const g = seg.gfxIn && KM.getInput(seg.gfxIn);
    if (g) {
      if (g.type === 'title') { if (seg.ta) KM.titles.setField(g, 0, seg.ta); if (seg.tb) KM.titles.setField(g, 1, seg.tb); }
      const ch = S.overlays[+seg.gfxCh];
      const on = ch && ch.inputId === g.id && (ch.phase === 'in' || ch.phase === 'on');
      if (!on) E.overlay(+seg.gfxCh, g.id, 'in'); else if (g.type === 'title' && (seg.ta || seg.tb)) KM.titles.animIn(g);
    }
    RD.cur = i; RD.t0 = Date.now(); RD.running = true; RD.warned = false;
    // siapkan segmen berikutnya di Preview (setelah transisi selesai)
    const nx = L[i + 1];
    if (data().cue !== false && nx && nx.input && KM.getInput(nx.input)) setTimeout(() => { if (RD.cur === i && S.programId !== nx.input) E.setPreview(nx.input); }, wait + 50);
    KM.changed('rundown');
    return true;
  };
  RD.next = () => { if (!items().length) { KM.toast('Rundown masih kosong — tambah segmen di tab Rundown', 'warn'); return false; } if (RD.cur >= items().length - 1 && RD.running) { KM.toast('Sudah segmen terakhir'); return false; } return RD.go(RD.running ? RD.cur + 1 : Math.max(0, RD.cur + 1)); };
  RD.prev = () => (RD.cur > 0 ? RD.go(RD.cur - 1) : false);
  RD.start = () => RD.go(0);
  RD.stop = () => { RD.running = false; KM.changed('rundown'); };
  RD.reset = () => { RD.running = false; RD.cur = -1; KM.changed('rundown'); };

  // jam: lanjut otomatis & tanda waktu habis
  setInterval(() => {
    if (!RD.running) return;
    const r = RD.remain(), seg = items()[RD.cur];
    if (r != null && r <= 0) {
      if (seg && seg.auto && RD.cur < items().length - 1) { RD.next(); return; }
      if (!RD.warned) { RD.warned = true; KM.toast('⏱ Waktu segmen "' + (seg ? seg.title : '') + '" habis', 'warn', 4000); }
    }
    tick();
  }, 250);

  // ---------- tampilan ----------
  let box = null;
  function tick() {
    const s = items()[RD.cur], r = RD.remain();
    const chip = document.getElementById('st-rundown');
    if (chip) {
      chip.hidden = !RD.running;
      if (RD.running && s) { chip.textContent = '▶ ' + (RD.cur + 1) + '/' + items().length + ' · ' + (r == null ? fmt(RD.elapsed()) : fmt(r)); chip.classList.toggle('over', r != null && r < 0); chip.classList.toggle('soon', r != null && r >= 0 && r < 30); }
    }
    if (!box || !box.isConnected) return;
    const big = box.querySelector('.rdtime'); if (!big) return;
    big.textContent = !RD.running ? '—:—' : r == null ? fmt(RD.elapsed()) : fmt(r);
    big.className = 'rdtime' + (r != null && r < 0 ? ' over' : r != null && r < 30 ? ' soon' : '');
    const bar = box.querySelector('.rdbar i'); if (bar) bar.style.width = (s && +s.dur > 0 && RD.running ? Math.min(100, RD.elapsed() / +s.dur * 100) : 0) + '%';
  }
  const inputOpts = (sel, blank) => [h('option', { value: '' }, blank)].concat(S.inputs.map((i) => h('option', { value: i.id, selected: i.id === sel }, KM.inputNum(i) + '. ' + i.title)));
  function segCard(seg, k) {
    const set = (key, v, re) => { seg[key] = v; KM.saveSettings(); if (re) render(); };
    const g = seg.gfxIn && KM.getInput(seg.gfxIn), isT = g && g.type === 'title';
    const fl = isT ? KM.titles.defs(g).slice(0, 2) : [];
    const durIn = h('input.rddur', { value: fmt(+seg.dur || 0), title: 'Durasi (menit:detik). 0:00 = tanpa batas waktu', onchange: (e) => { const m = /^(\d+)(?::(\d{1,2}))?$/.exec(e.target.value.trim()); const v = m ? (m[2] != null ? +m[1] * 60 + +m[2] : +m[1] * 60) : +seg.dur; set('dur', v); e.target.value = fmt(v); } });
    const cls = k === RD.cur && RD.running ? '.now' : k === RD.cur + 1 && RD.running ? '.next' : k < RD.cur && RD.running ? '.done' : '';
    return h('div.rdseg' + cls, { 'data-k': k },
      h('div.rdrow1',
        h('span.rdno', String(k + 1)),
        h('input.rdtitle', { value: seg.title, placeholder: 'Nama segmen', onchange: (e) => set('title', e.target.value) }),
        durIn,
        h('button.btn.sm' + (k === RD.cur && RD.running ? '.live' : ''), { title: 'Tayangkan segmen ini sekarang', onclick: () => RD.go(k) }, KI.el('play')),
        h('button.btn.sm.ic', { title: 'Naik', disabled: k === 0, onclick: () => { const L = items(); [L[k - 1], L[k]] = [L[k], L[k - 1]]; if (RD.cur === k) RD.cur--; else if (RD.cur === k - 1) RD.cur++; save(); render(); } }, '↑'),
        h('button.btn.sm.ic', { title: 'Turun', disabled: k === items().length - 1, onclick: () => { const L = items(); [L[k + 1], L[k]] = [L[k], L[k + 1]]; if (RD.cur === k) RD.cur++; else if (RD.cur === k + 1) RD.cur--; save(); render(); } }, '↓'),
        h('button.btn.sm.ic', { title: 'Hapus segmen', onclick: () => { items().splice(k, 1); if (RD.cur >= k) RD.cur = Math.max(-1, RD.cur - 1); save(); render(); } }, '✕')),
      h('div.rdrow2',
        h('select', { title: 'Input yang tayang di Program', onchange: (e) => set('input', e.target.value) }, inputOpts(seg.input, '— input tetap —')),
        h('select', { title: 'Transisi ke input segmen', onchange: (e) => set('trans', e.target.value === 'cut' ? 'cut' : +e.target.value) },
          [h('option', { value: 'cut', selected: seg.trans === 'cut' }, 'Cut')].concat(KM.settings.transitions.map((t, i) => h('option', { value: i, selected: seg.trans !== 'cut' && +seg.trans === i }, (KM.engine.TRANSITIONS[t.type] || t.type) + ' ' + t.dur + 'ms')))),
        h('select', { title: 'Grafis (overlay) selama segmen', onchange: (e) => set('gfxIn', e.target.value, true) }, inputOpts(seg.gfxIn, '— tanpa grafis —')),
        h('select.rdch', { title: 'Saluran overlay', disabled: !seg.gfxIn, onchange: (e) => set('gfxCh', +e.target.value) }, [0, 1, 2, 3].map((i) => h('option', { value: i, selected: +seg.gfxCh === i }, 'OV' + (i + 1))))),
      isT ? h('div.rdrow3', ...fl.map((f, i) => h('input', { value: i ? seg.tb : seg.ta, placeholder: f.label + ' (kosong = tidak diubah)', onchange: (e) => set(i ? 'tb' : 'ta', e.target.value) }))) : null,
      h('div.rdrow3',
        h('input.rdnote', { value: seg.note, placeholder: 'Catatan operator (mis. "MC panggil penceramah")', onchange: (e) => set('note', e.target.value) }),
        h('label.rdauto', { title: 'Saat waktu habis langsung pindah ke segmen berikutnya' }, h('input', { type: 'checkbox', checked: !!seg.auto, onchange: (e) => set('auto', e.target.checked) }), 'Lanjut otomatis')));
  }
  function render() {
    box = KM.$('#dock-rundown'); if (!box) return;
    const ae = document.activeElement; if (ae && box.contains(ae) && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return; // sedang mengetik
    const L = items(), cur = L[RD.cur], nx = RD.running ? L[RD.cur + 1] : L[Math.max(0, RD.cur + 1)];
    const sc = box.querySelector('.rdlist'), top = sc ? sc.scrollTop : 0;
    const list = h('div.rdlist', L.length ? L.map(segCard) : [h('div.cempty', 'Belum ada segmen. Contoh pengajian: Pembukaan → Tilawah → Sambutan → Tausiyah → Doa → Penutup.')]);
    box.replaceChildren(h('div.sidep.rdq',
      KM.dock.ui.phead('list', 'Rundown', L.length + ' segmen' + (L.length ? ' • total ' + fmt(L.reduce((a, s) => a + (+s.dur || 0), 0)) : ''),
        h('div.row.ptools', h('button.btn.sm', { onclick: () => { RD.add(); render(); requestAnimationFrame(() => { const l = box.querySelector('.rdlist'); if (l) l.scrollTop = l.scrollHeight; }); } }, KI.el('plus'), 'Segmen'))),
      h('div.rdnow.wide',
        h('div.rdcur', h('small', RD.running ? 'SEKARANG ' + (RD.cur + 1) + '/' + L.length : 'BELUM BERJALAN'), h('b', cur && RD.running ? cur.title : '—'), cur && RD.running && cur.note ? h('div.rdn', '📝 ' + cur.note) : null),
        h('div.rdtime', '—:—'),
        h('div.rdbar', h('i')),
        h('div.rdnext', h('small', 'BERIKUTNYA'), h('span', nx ? (RD.running ? RD.cur + 2 : RD.cur + 2) + '. ' + nx.title : '— akhir rundown —')),
        h('div.rdbtns',
          h('button.btn', { title: 'Segmen sebelumnya', disabled: !RD.running || RD.cur <= 0, onclick: () => RD.prev() }, '⏮'),
          h('button.btn.pri.rdgo', { disabled: !L.length || (RD.running && RD.cur >= L.length - 1), onclick: () => RD.next() }, RD.running ? 'Berikutnya ⏭' : (RD.cur >= 0 ? 'Lanjut ⏭' : 'Mulai ▶')),
          h('button.btn', { title: RD.running ? 'Hentikan jam rundown (tayangan tidak diubah)' : 'Ulang dari awal', onclick: () => (RD.running ? RD.stop() : RD.reset()) }, RD.running ? '⏹' : '↺'))),
      list,
      h('label.rdcue.wide', h('input', { type: 'checkbox', checked: data().cue !== false, onchange: (e) => { data().cue = e.target.checked; KM.saveSettings(); } }), 'Siapkan input segmen berikutnya di Preview')));
    const nl = box.querySelector('.rdlist'); if (nl) nl.scrollTop = top;
    tick();
  }
  RD.render = render;
  KM.on('change', (w) => { if ((w === 'rundown' || w === 'inputs') && KM.dock && KM.dock.cur === 'rundown') { clearTimeout(render.t); render.t = setTimeout(render, 60); } });
  document.addEventListener('DOMContentLoaded', () => { if (KM.dock) KM.dock.register('rundown', render); });
  if (KM.dock) KM.dock.register('rundown', render);
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#st-rundown')) KM.ui.dockTab('rundown'); });
})(window.KM);
