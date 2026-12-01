/* KLM - Kontroler MIDI (Behringer X-Touch, Korg nanoKONTROL, Akai APC/MIDImix, dll.) lewat Web MIDI.
   Cara pakai: Pengaturan → MIDI → "+ Tambah" → gerakkan fader/tekan tombol di kontroler (dipelajari otomatis) → pilih aksi.
   - Fader/knob (CC): volume input, Master/Bus A/Bus B, T-bar transisi.
   - Tombol (note / CC): fungsi apa saja dari daftar fungsi KLM (Cut, Fade, PreviewInput, Overlay, Rekam, RundownNext, …),
     atau Talkback (tahan untuk bicara).
   - Lampu tombol mengikuti tally (Preview/Program/Overlay) bila kontroler mendukung (note on velocity 127/0). */
'use strict';
(function (KM) {
  const h = KM.h, S = KM.state;
  const M = KM.midi = { access: null, ok: false, err: '', learn: null, last: null, inputs: [], outputs: [] };
  const cfg = () => { const st = KM.settings; const c = st.midi || (st.midi = {}); if (!Array.isArray(c.map)) c.map = []; if (c.on == null) c.on = true; if (c.leds == null) c.leds = true; return c; };
  M.cfg = cfg;
  const save = () => KM.saveSettings();

  /** pesan MIDI → {type:'cc'|'note', ch, num, val, on} */
  function parse(d) {
    const st = d[0] & 0xf0, ch = (d[0] & 0x0f) + 1;
    if (st === 0xb0) return { type: 'cc', ch, num: d[1], val: d[2], on: d[2] > 63 };
    if (st === 0x90) return { type: 'note', ch, num: d[1], val: d[2], on: d[2] > 0 };
    if (st === 0x80) return { type: 'note', ch, num: d[1], val: 0, on: false };
    if (st === 0xe0) return { type: 'pb', ch, num: 0, val: ((d[2] << 7) | d[1]) / 16383 * 127, on: true }; // fader bermotor (Mackie) = pitch bend per kanal
    return null;
  }
  const keyOf = (m) => m.type + ':' + m.ch + ':' + m.num;
  const label = (m) => (m.type === 'cc' ? 'CC ' + m.num : m.type === 'pb' ? 'Fader (PB)' : 'Note ' + m.num) + ' · ch ' + m.ch;

  // ---- aksi ----
  const FADERS = [['tbar', 'T-bar transisi'], ['bus:M', 'Volume MASTER'], ['bus:A', 'Volume Bus A'], ['bus:B', 'Volume Bus B']];
  const BUTTONS = [['Cut', 'Cut'], ['Transition1', 'Transisi 1 (Auto)'], ['Transition2', 'Transisi 2'], ['FadeToBlack', 'Fade to black'], ['PreviewInput', 'Preview input …'], ['CutDirect', 'Cut langsung ke input …'],
    ['OverlayInput1', 'Overlay 1 (input …)'], ['OverlayInput2', 'Overlay 2 (input …)'], ['OverlayInput3', 'Overlay 3 (input …)'], ['OverlayInput4', 'Overlay 4 (input …)'],
    ['AudioOn', 'Unmute input …'], ['Audio', 'Mute/unmute input …'], ['StartStopRecording', 'Rekam mulai/berhenti'], ['StartStopStreaming', 'Streaming mulai/berhenti'],
    ['RundownNext', 'Rundown: Berikutnya'], ['RundownPrevious', 'Rundown: Sebelumnya'], ['_talk', 'Talkback (tahan untuk bicara)'], ['_replay', 'Replay: tandai 8 detik'], ['QuickPlay', 'Quick Play input …']];
  M.FADERS = FADERS; M.BUTTONS = BUTTONS;
  let raf = 0; const pend = new Map();
  function applyFader(a, v) {
    const E = KM.engine;
    if (a.target === 'tbar') return E.setTbar(v / 127);
    if (a.target.startsWith('bus:')) return KM.audio.setBusVol(a.target.slice(4), Math.round(v / 127 * 100));
    if (a.target.startsWith('in:')) { const i = KM.getInput(a.target.slice(3)); if (i) KM.audio.set(i, 'vol', Math.round(v / 127 * 100)); }
  }
  function handle(dev, m) {
    const c = cfg();
    if (M.learn) { const L = M.learn; M.learn = null; L(Object.assign({ dev }, m)); return; }
    M.last = Object.assign({ dev, t: Date.now() }, m); KM.emit('midi', M.last);
    if (!c.on) return;
    for (const r of c.map) {
      if (r.key !== keyOf(m) || (r.dev && r.dev !== '*' && r.dev !== dev)) continue;
      const a = r.act || {};
      if (a.kind === 'fader') {
        // gabung banyak pesan fader dalam satu frame (fader digeser cepat = ratusan pesan/detik)
        pend.set(r.id, [a, m.val]);
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; for (const [, [aa, vv]] of pend) applyFader(aa, vv); pend.clear(); });
        continue;
      }
      if (a.fn === '_talk') { if (m.on) KM.talk && KM.talk.start('all'); else KM.talk && KM.talk.stop(); continue; }
      if (!m.on) continue; // tombol: hanya saat ditekan
      if (a.fn === '_replay') { KM.replay.mark(8); continue; }
      const p = {}; if (a.input) p.Input = a.input; if (a.value !== '' && a.value != null) p.Value = a.value;
      KM.api.exec(a.fn, p).catch((e) => KM.toast('MIDI: ' + e.message, 'warn'));
    }
  }

  // ---- lampu tombol (tally) ----
  let lastLeds = '';
  function leds() {
    const c = cfg(); if (!c.leds || !M.outputs.length) return;
    const st = [];
    for (const r of c.map) {
      if (!r.act || r.act.kind === 'fader' || r.type !== 'note') continue;
      const a = r.act; let on = false;
      if (a.fn === 'PreviewInput') on = a.input === S.previewId;
      else if (a.fn === 'CutDirect' || a.fn === 'QuickPlay') on = a.input === S.programId;
      else if (/^OverlayInput(\d)$/.test(a.fn)) { const ch = S.overlays[+a.fn.slice(-1) - 1]; on = !!ch && ch.phase !== 'off'; }
      else if (a.fn === 'StartStopRecording') on = !!S.recording;
      else if (a.fn === 'StartStopStreaming') on = !!S.streaming;
      else if (a.fn === 'FadeToBlack') on = !!S.ftb.on;
      else if (a.fn === '_talk') on = !!(KM.talk && KM.talk.on);
      else continue;
      st.push([r.ch, r.num, on ? 127 : 0]);
    }
    const k = JSON.stringify(st); if (k === lastLeds) return; lastLeds = k;
    for (const o of M.outputs) for (const [ch, n, v] of st) { try { o.send([0x90 | ((ch - 1) & 15), n, v]); } catch (e) {} }
  }
  KM.on('change', (w) => { if (/^(preview|program|tally|overlay|rec|stream|talk|ftb|inputs)$/.test(w)) leds(); });

  // ---- akses perangkat ----
  function bind() {
    M.inputs = []; M.outputs = [];
    if (!M.access) return;
    M.access.inputs.forEach((i) => { M.inputs.push(i); i.onmidimessage = (e) => { const m = parse(e.data); if (m) handle(i.name, m); }; });
    M.access.outputs.forEach((o) => M.outputs.push(o));
    lastLeds = ''; leds();
    KM.emit('midi-dev');
  }
  M.init = async function () {
    if (M.access || !navigator.requestMIDIAccess) { if (!navigator.requestMIDIAccess) M.err = 'Web MIDI tidak tersedia'; return; }
    try {
      M.access = await navigator.requestMIDIAccess({ sysex: false });
      M.access.onstatechange = (e) => { bind(); if (e.port && e.port.type === 'input' && e.port.state === 'connected' && cfg().map.length) KM.toast('🎹 Kontroler MIDI tersambung: ' + e.port.name, 'ok', 3000); };
      M.ok = true; bind();
    } catch (e) { M.err = e.message; }
  };
  // hanya dibuka bila sudah pernah dipetakan (tidak meminta izin MIDI tanpa perlu)
  setTimeout(() => { if (cfg().map.length) M.init(); }, 2500);

  // ---------- pengaturan (tab MIDI di Pengaturan) ----------
  M.pane = function (helpers) {
    const { chk } = helpers, c = cfg();
    const wrap = h('div');
    const draw = () => {
      const inOpts = (sel) => [h('option', { value: '' }, '— pilih input —')].concat(S.inputs.map((i) => h('option', { value: i.id, selected: i.id === sel }, KM.inputNum(i) + '. ' + i.title)));
      const rowOf = (r, idx) => {
        const a = r.act || (r.act = r.type === 'note' ? { kind: 'fn', fn: 'Cut' } : { kind: 'fader', target: 'tbar' });
        const isF = a.kind === 'fader';
        const kindSel = h('select', { onchange: (e) => { r.act = e.target.value === 'fader' ? { kind: 'fader', target: 'tbar' } : { kind: 'fn', fn: 'Cut' }; save(); draw(); } },
          h('option', { value: 'fader', selected: isF }, 'Fader / knob'), h('option', { value: 'fn', selected: !isF }, 'Tombol'));
        let act;
        if (isF) {
          act = h('select', { onchange: (e) => { a.target = e.target.value; save(); } },
            FADERS.map(([v, l]) => h('option', { value: v, selected: a.target === v }, l)).concat(S.inputs.filter((i) => KM.inputs.hasAudio(i)).map((i) => h('option', { value: 'in:' + i.id, selected: a.target === 'in:' + i.id }, 'Volume ' + KM.inputNum(i) + '. ' + i.title))));
        } else {
          const all = KM.api.list().filter((f) => !BUTTONS.some(([k]) => k === f));
          const needIn = a.fn && (/…/.test((BUTTONS.find(([k]) => k === a.fn) || [])[1] || '') || (!BUTTONS.some(([k]) => k === a.fn) && KM.api.usesInput(a.fn)));
          act = h('div.row',
            h('select', { onchange: (e) => { a.fn = e.target.value; save(); draw(); } }, BUTTONS.map(([v, l]) => h('option', { value: v, selected: a.fn === v }, l)), h('optgroup', { label: 'Semua fungsi KLM' }, all.map((f) => h('option', { value: f, selected: a.fn === f }, f)))),
            needIn ? h('select', { onchange: (e) => { a.input = e.target.value; save(); leds(); } }, inOpts(a.input)) : null,
            KM.api.usesValue(a.fn) && !BUTTONS.some(([k]) => k === a.fn) ? h('input', { value: a.value || '', placeholder: 'Value', style: { width: '80px' }, onchange: (e) => { a.value = e.target.value; save(); } }) : null);
        }
        return h('div.midirow', h('span.mkey', { title: r.dev || 'semua perangkat' }, label(r)), kindSel, act,
          h('button.btn.sm.ic', { title: 'Hapus', onclick: () => { c.map.splice(idx, 1); save(); draw(); } }, '✕'));
      };
      const last = h('p.muted.mlast', M.last ? 'Terakhir diterima: ' + label(M.last) + ' = ' + Math.round(M.last.val) + ' (' + M.last.dev + ')' : 'Gerakkan kontroler untuk menguji — pesan yang diterima tampil di sini.');
      wrap.replaceChildren(
        h('div.sec', h('h4', 'Kontroler MIDI'),
          !M.ok ? h('div.row', h('button.btn.pri', { onclick: async () => { await M.init(); draw(); } }, 'Aktifkan MIDI'), h('span.muted', M.err || 'Sambungkan kontroler USB lalu klik Aktifkan.'))
            : h('p.muted', M.inputs.length ? 'Perangkat: ' + M.inputs.map((i) => i.name).join(', ') : 'Belum ada kontroler MIDI tersambung (colok USB — langsung terdeteksi).'),
          chk('Gunakan kontroler MIDI', c.on, (v) => { c.on = v; save(); }),
          chk('Lampu tombol mengikuti tally (Preview/Program/Overlay/Rekam)', c.leds, (v) => { c.leds = v; save(); lastLeds = ''; leds(); }),
          last),
        h('div.sec', h('h4', 'Pemetaan'),
          h('div.midimap', c.map.length ? c.map.map(rowOf) : [h('p.muted', 'Belum ada. Klik "+ Tambah", lalu gerakkan fader atau tekan tombol di kontroler.')]),
          h('div.row', h('button.btn.pri', {
            onclick: async (e) => {
              if (!M.ok) await M.init(); if (!M.ok) return KM.toast('MIDI tidak tersedia: ' + M.err, 'err');
              const b = e.currentTarget; b.textContent = '… gerakkan fader / tekan tombol di kontroler (Esc batal)'; b.disabled = true;
              const cancel = (ev) => { if (ev.key === 'Escape') { M.learn = null; document.removeEventListener('keydown', cancel, true); draw(); } };
              document.addEventListener('keydown', cancel, true);
              M.learn = (m) => {
                document.removeEventListener('keydown', cancel, true);
                const k = keyOf(m);
                if (c.map.some((r) => r.key === k && r.dev === m.dev)) { KM.toast(label(m) + ' sudah dipetakan', 'warn'); draw(); return; }
                // CC yang dikirim dengan nilai bervariasi = fader/knob; note = tombol
                c.map.push({ id: KM.uid(), key: k, type: m.type, ch: m.ch, num: m.num, dev: m.dev, act: m.type === 'note' ? { kind: 'fn', fn: 'Cut' } : { kind: 'fader', target: 'tbar' } });
                save(); draw();
              };
            }
          }, KI.el('plus'), 'Tambah'), c.map.length ? h('button.btn', { onclick: async () => { if (await KM.ui.confirm('Hapus semua pemetaan MIDI?', 'Hapus')) { c.map.length = 0; save(); draw(); } } }, 'Hapus semua') : null),
          h('p.muted', 'Tips: fader bermotor Mackie/X-Touch mengirim "pitch bend" per kanal — juga bisa dipelajari. Pemetaan ikut tersimpan di preset.')));
    };
    draw();
    pane = { wrap, draw };
    return wrap;
  };
  let pane = null;
  KM.on('midi', () => { const w = pane && pane.wrap; if (!w || !w.isConnected) return; const m = w.querySelector('.mlast'); if (m && M.last) m.textContent = 'Terakhir diterima: ' + label(M.last) + ' = ' + Math.round(M.last.val) + ' (' + M.last.dev + ')'; });
  KM.on('midi-dev', () => { if (pane && pane.wrap.isConnected) pane.draw(); });
  M._test = { parse, handle, keyOf };
})(window.KM);
