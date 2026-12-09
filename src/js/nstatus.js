/* KLM — lencana & panel "KLM Native" di bilah status (KLM Native M7)
 * Sekilas terlihat apa yang sedang digambar / dicampur / direkam mesin native (aman dari tampilan macet) dan apa yang masih
 * lewat jalur tampilan KLM — beserta sebabnya. Klik lencana → panel status + sakelar cepat. */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const N = () => KM.nengine;
  function snap() {
    const n = N(); if (!n) return null;
    const on = n.state === 'ready';
    const outs = n.outs ? [...n.outs.values()] : [];
    const strips = KM.audio && KM.audio.strips ? [...KM.audio.strips.values()] : [];
    return {
      on, state: n.state || 'off', adapter: n.adapter || '', fps: n.fps || 0, ms: n.ms || 0,
      pgm: !!n.pgm, pvw: !!n.pvw, why: n.why || {},
      mix: !!(n.mixOn && n.mixOn()), natStrips: strips.filter((x) => x.nat).length, strips: strips.length,
      rec: outs.filter((x) => x.kind === 'file').length, str: outs.filter((x) => x.kind === 'ts').length, iso: outs.filter((x) => x.iso).length,
      outWhy: n.outWhy ? n.outWhy() : '', mons: n.mons ? n.mons.size : 0, rb: !!(KM.rbuf && KM.rbuf.on()), rbSecs: KM.rbuf ? KM.rbuf.secs : 0,
      bridge: n.gStats ? n.gStats().length : 0, restarts: n.restarts || 0
    };
  }
  const badge = h('span.st.natst', { id: 'st-native', role: 'button', tabindex: '0', title: 'KLM Native — klik untuk status' });
  function tick() {
    const s = snap(); if (!s) return;
    const dot = (ok, label) => '<i class="nd ' + (ok ? 'ok' : 'off') + '"></i>' + label;
    // mesin mati → lencana disembunyikan (tidak menambah lebar bilah atas); aktif → ikon + 3 titik V / A / O
    const html = (window.KI ? KI.svg('zap') : '⚡') + dot(s.pgm, '') + dot(s.mix, '') + dot(!s.outWhy, '');
    badge.hidden = !s.on; document.body.classList.toggle('nat-on', s.on); // bilah atas sempit: chip resolusi disembunyikan (ada di panel)
    if (badge._v !== html) { badge._v = html; badge.innerHTML = html; }
    badge.classList.toggle('on', s.on); badge.classList.toggle('part', s.on && (!s.pgm || !s.mix || !!s.outWhy));
    badge.title = s.on ? 'KLM Native aktif (' + s.adapter + ') — V: Program digambar GPU ' + (s.pgm ? '✓' : '✗') + ' • A: audio dicampur mesin ' + (s.mix ? '✓' : '✗') + ' • O: rekam/live lewat mesin ' + (!s.outWhy ? '✓' : '✗ ' + s.outWhy) + '. Klik untuk rincian.' : 'Mesin native mati — klik untuk menyalakan';
  }
  function panel() {
    const body = h('div.natpanel');
    const draw = () => {
      const s = snap(); if (!s) return;
      const row = (ok, title, detail) => h('div.natrow', h('i.nd' + (ok === null ? '.na' : ok ? '.ok' : '.off')), h('div', h('b', title), detail ? h('div.muted', detail) : null));
      const why = Object.entries(s.why).filter(([, v]) => v).map(([k, v]) => k + ': ' + v).join(' • ');
      body.replaceChildren(
        h('p.muted', 'Bagian yang digambar, dicampur, dan direkam mesin native tetap jalan walau tampilan KLM macet, crash, atau dimuat ulang.'),
        row(s.on, 'Mesin video native', s.on ? s.adapter + ' • ' + KM.settings.width + '×' + KM.settings.height + ' ' + KM.settings.fps + 'p • ' + s.fps + ' fps • ' + (+s.ms).toFixed(1) + ' ms/frame' + (s.restarts ? ' • dimulai ulang ' + s.restarts + '×' : '') : 'Status: ' + s.state),
        row(s.on ? s.pgm : null, 'Program & Preview di GPU', s.pgm && s.pvw ? 'Program ✓ Preview ✓' : why || (s.pgm ? 'Program ✓ • Preview lewat KLM' : 'lewat tampilan KLM')),
        row(s.on ? s.mix : null, 'Mixer audio di mesin', s.mix ? s.natStrips + ' dari ' + s.strips + ' strip dicampur mesin (sisanya — efek/VST, KLMCAM, Call — diproses KLM lalu dikirim ke mesin)' : KM.settings.nativeMix === false ? 'dimatikan di Pengaturan' : (KM.settings.masterFx || []).some((x) => x.on !== false) ? 'rak efek Master aktif → Master dicampur KLM' : 'mati'),
        row(s.on ? !s.outWhy : null, 'Rekam, live, MultiCorder lewat mesin', !s.outWhy ? 'siap' + (s.rec || s.str || s.iso ? ' • aktif: ' + [s.rec && 'rekam', s.str && 'live', s.iso && s.iso + ' ISO'].filter(Boolean).join(', ') : '') : s.outWhy),
        row(s.on ? s.mons > 0 : null, 'Monitor luar milik mesin', s.mons ? s.mons + ' layar tayang' : 'tidak ada (Output → Output Eksternal → pilih monitor)'),
        row(s.on ? s.rb : null, 'Replay buffer', s.rb ? s.rbSecs + ' detik terakhir siap disimpan (hotkey ReplayBufferSave)' : 'mati'),
        s.bridge ? row(true, 'Jembatan native', s.bridge + ' input (Call / Mirroring / Replay / UTC di Program) dikirim ke mesin sebagai frame') : null,
        h('div.row', { style: { marginTop: '10px', flexWrap: 'wrap', gap: '6px' } },
          h('button.btn' + (s.on ? '' : '.pri'), { onclick: () => { KM.nengine.set(!s.on); setTimeout(draw, 1500); } }, s.on ? 'Matikan mesin native' : 'Nyalakan mesin native'),
          s.on ? h('button.btn', { onclick: () => { KM.settings.nativeMix = KM.settings.nativeMix === false; KM.saveSettings(); setTimeout(draw, 300); } }, KM.settings.nativeMix === false ? 'Nyalakan mixer audio mesin' : 'Matikan mixer audio mesin') : null,
          s.on ? h('button.btn', { onclick: () => { KM.rbuf.toggle(); setTimeout(draw, 1200); } }, s.rb ? 'Hentikan replay buffer' : 'Mulai replay buffer') : null,
          h('button.btn', { onclick: () => { if (KM.health && KM.health.open) KM.health.open(); } }, 'Kesehatan sistem')));
    };
    draw(); const iv = setInterval(() => { if (!body.isConnected) return clearInterval(iv); draw(); }, 1000);
    KM.ui.modal('⚡ KLM Native', body, [{ label: 'Tutup', cls: 'pri', fn: () => {} }]);
  }
  badge.addEventListener('click', panel);
  badge.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); panel(); } });
  const mount = () => { const ref = document.getElementById('st-fps'); if (!ref) return setTimeout(mount, 200); ref.parentNode.insertBefore(badge, ref); ref.style.cursor = 'pointer'; ref.addEventListener('click', panel); setInterval(tick, 500); tick(); }; // angka fps juga membuka panel
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  KM.nstatus = { snap, panel };
})(window.KM);
