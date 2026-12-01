/* KLM - Subtitle otomatis dari suara.
   Pengenalan suara memakai layanan gratis bawaan Google Chrome / Microsoft Edge (bahasa Indonesia, Jawa, Sunda, dll.):
   halaman http://127.0.0.1:<port>/subtitle dibuka di Chrome/Edge PC ini, mendengarkan mic, lalu mengirim teks ke KLM.
   (Electron tidak punya layanan pengenalan suara sendiri, karena itu memakai browser.)
   Teks tampil lewat input title "Subtitle Otomatis" di Overlay pilihan — ikut ke Program, rekaman, streaming, vertikal.
   Transkrip disimpan dengan waktu → bisa diunduh sebagai file .srt untuk YouTube / editor video. */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const SB = KM.sub = { on: false, last: 0, finals: [], interim: '', log: [], t0: 0, peer: false };
  const cfg = () => { const st = KM.settings; const c = st.sub || (st.sub = {}); if (c.ovl == null) c.ovl = 2; if (c.clear == null) c.clear = 4; if (c.show == null) c.show = true; return c; };
  SB.cfg = cfg;
  const subInput = (make) => {
    let inp = S.inputs.find((i) => i.type === 'title' && i.opts && i.opts.template === 'live-subtitle');
    if (!inp && make) inp = KM.inputs.create('title', { title: 'Subtitle Otomatis', opts: { template: 'live-subtitle', theme: 'hitam', fields: { teks: '' } } });
    return inp;
  };
  let clearT = null, pushT = 0, pend = false;
  function display() {
    const txt = (SB.finals.slice(-3).join(' ') + (SB.interim ? ' ' + SB.interim : '')).trim().slice(-220);
    const inp = subInput(SB.on && cfg().show && !!txt); if (!inp) return;
    inp.opts.fields = inp.opts.fields || {}; inp.opts.fields.teks = txt;
    // perbarui gambar maks ±6×/detik (mesin native merasterisasi ulang tiap perubahan)
    const now = performance.now();
    if (now - pushT < 160) { if (!pend) { pend = true; setTimeout(() => { pend = false; pushT = performance.now(); KM.changed('title'); }, 170); } }
    else { pushT = now; KM.changed('title'); }
    if (SB.on && cfg().show && txt) {
      const n = KM.clamp(+cfg().ovl, 0, 3), ch = S.overlays[n];
      if (!(ch && ch.inputId === inp.id && (ch.phase === 'in' || ch.phase === 'on'))) KM.engine.overlay(n, inp.id, 'in');
    }
    clearTimeout(clearT);
    const c = +cfg().clear; if (c > 0) clearT = setTimeout(() => { SB.finals = []; SB.interim = ''; hide(); }, c * 1000);
  }
  function hide() {
    const inp = subInput(false); if (!inp) return;
    S.overlays.forEach((o, i) => { if (o.inputId === inp.id && o.phase !== 'off') KM.engine.overlay(i, inp.id, 'out'); });
    setTimeout(() => { if (!SB.finals.length && !SB.interim && inp.opts.fields) { inp.opts.fields.teks = ''; KM.changed('title'); } }, 900);
  }
  /** pesan dari halaman subtitle: {text, final} */
  SB.onText = function (m) {
    SB.peer = true; SB.last = Date.now();
    const t = String(m.text || '').trim();
    if (m.final) {
      SB.interim = '';
      if (t) { SB.finals.push(t); if (SB.finals.length > 20) SB.finals.shift(); SB.log.push({ t: Date.now(), text: t }); if (SB.log.length > 5000) SB.log.shift(); }
    } else SB.interim = t;
    if (!SB.on) { upd(); return; }
    display(); upd();
  };
  SB.start = function () { SB.on = true; if (!SB.t0) SB.t0 = Date.now(); KM.link.send({ t: 'sub-ctl', cmd: 'start', bcast: 'subtitle' }); upd(); };
  SB.stop = function () { SB.on = false; SB.finals = []; SB.interim = ''; hide(); upd(); };
  /** buka halaman subtitle di browser bawaan (Chrome/Edge) */
  SB.openPage = function () {
    const port = (KM.link.ports && KM.link.ports.http) || location.port || 8620;
    window.open('http://127.0.0.1:' + port + '/subtitle', '_blank');
  };
  /** transkrip → SRT (waktu relatif terhadap awal rekaman bila sedang/pernah merekam, selain itu awal subtitle) */
  SB.srt = function () {
    if (!SB.log.length) return '';
    const base = (KM.rec && KM.rec.recT0) || SB.log[0].t - 1000;
    const ts = (ms) => { ms = Math.max(0, ms); const hh = Math.floor(ms / 3600000), mm = Math.floor(ms / 60000) % 60, ss = Math.floor(ms / 1000) % 60, x = ms % 1000; return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0') + ',' + String(x).padStart(3, '0'); };
    // teks final datang SETELAH kalimat diucapkan: awal ≈ waktu terima − lama bicara (±65 ms/huruf), tanpa saling tumpang
    const spoken = (e) => KM.clamp(e.text.length * 65, 1000, 8000);
    let prevEnd = base;
    return SB.log.map((e, i) => {
      const nx = SB.log[i + 1], st = Math.max(prevEnd, e.t - spoken(e));
      let end = e.t + 1200; if (nx) end = Math.min(end, Math.max(st + 800, nx.t - spoken(nx)));
      prevEnd = end;
      return (i + 1) + '\n' + ts(st - base) + ' --> ' + ts(end - base) + '\n' + e.text + '\n';
    }).join('\n');
  };
  SB.saveSrt = async function () {
    const s = SB.srt(); if (!s) return KM.toast('Transkrip masih kosong', 'warn');
    const name = 'KLM-Subtitle-' + KM.stamp() + '.srt';
    if (KM.isElectron) { const p = KM.joinPath(await KM.defaultFolder('rec'), name); await window.klm.invoke('file:write-binary', p, new TextEncoder().encode(s).buffer); KM.toast('Transkrip tersimpan: ' + p, 'ok', 5000); }
    else KM.downloadBlob(new Blob([s], { type: 'text/plain' }), name);
  };

  // ---------- panel (tab Live) ----------
  let root = null, stEl = null, txtEl = null, btns = null;
  function upd() {
    if (!root) return;
    const alive = SB.peer && Date.now() - SB.last < 120000;
    stEl.className = 'pill ' + (alive ? 'ok' : 'warn'); stEl.textContent = alive ? 'halaman terhubung' : 'halaman belum dibuka';
    txtEl.textContent = (SB.finals.slice(-2).join(' ') + (SB.interim ? ' ' + SB.interim : '')).trim() || (SB.log.length ? '…' : 'Teks yang terdengar tampil di sini.');
    btns.replaceChildren(
      h('button.btn.sm' + (SB.on ? '.live' : '.pri'), { onclick: () => (SB.on ? SB.stop() : SB.start()) }, KI.el(SB.on ? 'stop' : 'play'), SB.on ? 'Hentikan di layar' : 'Tampilkan di layar'),
      h('button.btn.sm', { onclick: () => SB.openPage(), title: 'Buka halaman pengenal suara di Chrome/Edge PC ini' }, KI.el('mic'), 'Buka pendengar'),
      h('button.btn.sm', { disabled: !SB.log.length, onclick: () => SB.saveSrt(), title: 'Simpan transkrip sebagai file subtitle .srt' }, KI.el('download'), 'SRT (' + SB.log.length + ')'));
  }
  setInterval(() => { if (root && root.isConnected) upd(); }, 5000);
  SB.panel = function () {
    if (root) { upd(); return root; }
    const c = cfg(), { sel } = KM.dialogs.helpers;
    stEl = h('span.pill'); txtEl = h('div.subtxt'); btns = h('div.row.chead');
    root = h('div.chatp', btns, h('div.row', h('span.muted', 'Pendengar:'), stEl), txtEl,
      h('div.row.copt',
        h('label', 'Tampil di'), sel([0, 1, 2, 3].map((i) => [i, 'Overlay ' + (i + 1)]), c.ovl, (v) => { c.ovl = +v; KM.saveSettings(); }),
        h('label', 'Hilang setelah hening'), sel([[3, '3 dtk'], [4, '4 dtk'], [6, '6 dtk'], [10, '10 dtk'], [0, 'Tidak']], c.clear, (v) => { c.clear = +v; KM.saveSettings(); })),
      h('p.muted.note', '1) Klik "Buka pendengar" → halaman terbuka di Chrome/Edge → Mulai subtitle & izinkan mikrofon (pilih mic penceramah). 2) Klik "Tampilkan di layar". Pengenalan suara gratis dari Google/Microsoft (perlu internet); akurasi bergantung kejelasan suara.'));
    upd();
    return root;
  };
})(window.KM);
