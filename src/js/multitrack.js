/* KLM - Rekam audio multitrack: saat Rekam berjalan, Master / Bus A / Bus B dan input pilihan (mis. tiap mic)
   ikut direkam sebagai file WAV TERPISAH (48 kHz, 16/24-bit) — untuk di-mix ulang di Premiere, DaVinci, Audacity, Reaper.
   Semua track dimulai pada sampel yang sama (AudioWorklet menunggu waktu mulai yang sama) → langsung sejajar di editor.
   Input direkam pre-fader (setelah EQ/kompresor/efek, sebelum fader & mute) = track ISO yang aman dari salah geser fader. */
'use strict';
(function (KM) {
  const S = KM.state;
  const MT = KM.mt = { running: false, tracks: [], bytes: 0 };
  const cfg = () => { const st = KM.settings; const c = st.mt || (st.mt = {}); if (c.on == null) c.on = false; if (c.M == null) c.M = true; if (c.A == null) c.A = false; if (c.B == null) c.B = false; if (!Array.isArray(c.inputs)) c.inputs = []; if (!c.bits) c.bits = 24; return c; };
  MT.cfg = cfg;
  const WK = `
class MtRec extends AudioWorkletProcessor {
  constructor(o) {
    super(); this.bits = o.processorOptions.bits; this.t0 = Infinity; this.stopAt = Infinity; this.buf = []; this.n = 0; this.done = false;
    this.port.onmessage = (e) => { const d = e.data; if (d.start != null) this.t0 = d.start; if (d.stop != null) this.stopAt = d.stop; };
  }
  flush() {
    if (!this.n) return;
    const B = this.bits / 8, out = new ArrayBuffer(this.n * 2 * B), v = new DataView(out); let o = 0;
    const put = (s) => {
      const x = s > 1 ? 1 : s < -1 ? -1 : s;
      if (B === 2) { v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); o += 2; }
      else { const q = Math.round(x < 0 ? x * 8388608 : x * 8388607); v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3; }
    };
    for (const [L, R] of this.buf) for (let i = 0; i < L.length; i++) { put(L[i]); put(R[i]); }
    this.port.postMessage(out, [out]); this.buf = []; this.n = 0;
  }
  process(inputs) {
    if (this.done) return false;
    const t = currentTime, inp = inputs[0], N = 128;
    if (t >= this.stopAt) { this.flush(); this.port.postMessage('end'); this.done = true; return false; }
    if (t + N / sampleRate <= this.t0) return true;
    let L = inp && inp[0] ? inp[0] : new Float32Array(N), R = inp && inp[1] ? inp[1] : L;
    let off = 0; if (t < this.t0) off = Math.round((this.t0 - t) * sampleRate); // mulai tepat di sampel t0
    if (off > 0) { L = L.subarray(off); R = R.subarray(off); }
    this.buf.push([L.slice(), R.slice()]); this.n += L.length;
    if (this.n >= sampleRate / 4) this.flush();
    return true;
  }
}
registerProcessor('klm-mtrec', MtRec);`;
  let loaded = null;
  function header(bits, dataLen) {
    const b = new ArrayBuffer(44), v = new DataView(b), ch = 2, sr = 48000, ba = ch * bits / 8;
    const w = (o, s) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, Math.min(0xffffffff, 36 + dataLen), true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * ba, true); v.setUint16(32, ba, true); v.setUint16(34, bits, true);
    w(36, 'data'); v.setUint32(40, Math.min(0xffffffff, dataLen), true);
    return b;
  }
  const safe = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Input';
  async function writer(name) {
    if (KM.isElectron) {
      const folder = await KM.defaultFolder('rec'), path = KM.joinPath(folder, name);
      const id = await window.klm.invoke('file:open-writer', path); let q = Promise.resolve();
      return { path, write: (ab) => { q = q.then(() => window.klm.send('file:write-chunk', id, ab)); }, close: async (hdr) => { await q; await window.klm.invoke('file:close-writer', id); await window.klm.invoke('file:patch', path, 0, hdr); return path; } };
    }
    const parts = [];
    return { path: name, write: (ab) => parts.push(ab), close: async (hdr) => { parts[0] = hdr; KM.downloadBlob(new Blob(parts, { type: 'audio/wav' }), name); return name; } };
  }
  /** sumber yang direkam: [{label, node}] */
  function sources() {
    const A = KM.audio, c = cfg(), out = [];
    if (c.M) out.push({ label: 'Master', node: A.master.odly });
    if (c.A) out.push({ label: 'Bus A', node: A.busA.odly });
    if (c.B) out.push({ label: 'Bus B', node: A.busB.odly });
    for (const id of c.inputs) { const st = A.strips.get(id), inp = KM.getInput(id); if (st && inp) out.push({ label: KM.inputNum(inp) + ' ' + safe(inp.title), node: st.pan, iso: true }); }
    return out;
  }
  MT.start = async function () {
    if (MT.running) return true;
    const A = KM.audio; A.init(); const ctx = A.ctx, c = cfg();
    const src = sources(); if (!src.length) { KM.toast('Multitrack: belum ada track dipilih (Pengaturan → Rekam)', 'warn'); return false; }
    try { if (!loaded) loaded = ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WK], { type: 'text/javascript' }))); await loaded; } catch (e) { loaded = null; KM.toast('Multitrack tidak tersedia: ' + e.message, 'err'); return false; }
    const stamp = KM.stamp(), bits = +c.bits === 16 ? 16 : 24;
    MT.running = true; MT.bytes = 0; MT.t0 = Date.now(); MT.tracks = [];
    const start = ctx.currentTime + 0.25; // semua track mulai di sampel yang sama
    for (const s of src) {
      const name = 'KLM-' + stamp + ' ' + s.label + '.wav';
      const w = await writer(name);
      w.write(header(bits, 0));
      const node = new AudioWorkletNode(ctx, 'klm-mtrec', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit', processorOptions: { bits } });
      let dly = null;
      if (s.iso) { dly = ctx.createDelay(2.5); dly.delayTime.value = KM.clamp((+KM.settings.avOffset || 0) / 1000, 0, 2); s.node.connect(dly); dly.connect(node); } // sejajar dengan bus (penyelarasan A/V)
      else s.node.connect(node);
      const tr = { label: s.label, name, w, node, src: s.node, dly, len: 0, bits, ended: null };
      tr.ended = new Promise((res) => { node.port.onmessage = (e) => { if (e.data === 'end') return res(); tr.len += e.data.byteLength; MT.bytes += e.data.byteLength; w.write(e.data); }; });
      node.port.postMessage({ start });
      MT.tracks.push(tr);
    }
    KM.toast('● Multitrack: ' + MT.tracks.length + ' track WAV ' + bits + '-bit (' + MT.tracks.map((t) => t.label).join(', ') + ')', 'rec', 4000);
    KM.changed('mt');
    return true;
  };
  MT.stop = async function () {
    if (!MT.running) return;
    MT.running = false;
    const ctx = KM.audio.ctx, at = ctx.currentTime + 0.05, trs = MT.tracks;
    trs.forEach((t) => t.node.port.postMessage({ stop: at }));
    await Promise.race([Promise.all(trs.map((t) => t.ended)), new Promise((r) => setTimeout(r, 3000))]);
    const paths = [];
    for (const t of trs) {
      try { t.src.disconnect(t.dly || t.node); } catch (e) {} try { if (t.dly) t.dly.disconnect(); } catch (e) {}
      paths.push(await t.w.close(header(t.bits, t.len)));
    }
    MT.tracks = [];
    KM.toast('Multitrack tersimpan: ' + paths.length + ' file WAV', 'ok', 5000);
    KM.changed('mt');
  };
  /** perkiraan byte per detik (untuk Monitor Kesehatan) */
  MT.rate = () => (MT.running ? MT.tracks.length * 48000 * 2 * (MT.tracks[0] ? MT.tracks[0].bits / 8 : 3) : 0);
  // ikut tombol Rekam
  KM.on('change', (w) => {
    if (w !== 'rec') return;
    if (S.recording && cfg().on && !MT.running) MT.start();
    else if (!S.recording && MT.running) MT.stop();
  });

  /** bagian pengaturan (Pengaturan → Rekam) */
  MT.pane = function ({ chk, row, sel }) {
    const c = cfg(), h = KM.h, save = () => KM.saveSettings();
    const ins = S.inputs.filter((i) => KM.inputs.hasAudio(i));
    return h('div.sec', h('h4', 'Audio multitrack (WAV terpisah per track)'),
      chk('Rekam multitrack bersamaan dengan Rekam', c.on, (v) => { c.on = v; save(); }),
      h('div.mtgrid', chk('Master', c.M, (v) => { c.M = v; save(); }), chk('Bus A', c.A, (v) => { c.A = v; save(); }), chk('Bus B', c.B, (v) => { c.B = v; save(); }),
        ...ins.map((i) => chk(KM.inputNum(i) + '. ' + i.title + ' (ISO)', c.inputs.includes(i.id), (v) => { c.inputs = c.inputs.filter((x) => x !== i.id); if (v) c.inputs.push(i.id); save(); }))),
      row('Format', sel([[24, 'WAV 24-bit (kualitas editing)'], [16, 'WAV 16-bit (lebih kecil)']], c.bits, (v) => { c.bits = +v; save(); })),
      h('p.muted', 'File tersimpan di folder rekaman: "KLM-tanggal Master.wav", "… Bus A.wav", "… 3 Mic Ustadz.wav". Semua track mulai di sampel yang sama sehingga tinggal disejajarkan di awal timeline. Input = ISO (pre-fader). ±' + Math.round(48000 * 2 * (c.bits / 8) * 3600 / 1048576) + ' MB per track per jam.'));
  };
})(window.KM);
