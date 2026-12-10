/* KLM - Loudness (LUFS, ITU-R BS.1770-4 / EBU R128) + limiter true-peak lookahead di Master.
   Meter mengukur audio yang benar-benar keluar ke rekaman/streaming (setelah FX Master, limiter & mute).
   - Momentary (400 ms), Short-term (3 s), Integrated (berpagar -70 LUFS absolut & -10 LU relatif), True Peak (dBTP, oversampling 4×)
   - Limiter: lookahead 3 ms, ceiling true-peak (default -1 dBTP), release halus — mencegah suara pecah tanpa "memompa" seperti kompresor biasa.
   Bila AudioWorklet tidak tersedia, limiter lama (DynamicsCompressor) tetap dipakai. */
'use strict';
(function (KM) {
  const WORKLET = `
// interpolasi 4× (Catmull-Rom) untuk memperkirakan puncak antar-sampel (true peak)
function tp4(p0, p1, p2, p3) {
  let m = Math.abs(p2);
  for (let k = 1; k < 4; k++) { const t = k / 4, t2 = t * t, t3 = t2 * t;
    const v = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    const a = Math.abs(v); if (a > m) m = a; }
  return m;
}
class TpLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'ceiling', defaultValue: -1, minValue: -12, maxValue: 0 }, { name: 'release', defaultValue: 0.15, minValue: 0.02, maxValue: 1.5 }]; }
  constructor() {
    super();
    this.la = Math.round(sampleRate * 0.003); // lookahead 3 ms
    this.N = this.la + 1;
    this.buf = [new Float32Array(this.N), new Float32Array(this.N)];
    this.pk = new Float32Array(this.N); // puncak per posisi (untuk maksimum geser)
    this.w = 0; this.g = 1; this.hist = [[0, 0, 0], [0, 0, 0]]; this.grMin = 1; this.cnt = 0;
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0]; if (!out || !out.length) return true;
    const n = out[0].length, ceil = Math.pow(10, params.ceiling[0] / 20), rel = Math.exp(-1 / (params.release[0] * sampleRate));
    const L = inp && inp[0] ? inp[0] : null, R = inp && inp[1] ? inp[1] : L;
    const att = 1 / this.la;
    for (let i = 0; i < n; i++) {
      const l = L ? L[i] : 0, r = R ? R[i] : 0;
      const hl = this.hist[0], hr = this.hist[1];
      const p = Math.max(tp4(hl[0], hl[1], hl[2], l), tp4(hr[0], hr[1], hr[2], r));
      hl[0] = hl[1]; hl[1] = hl[2]; hl[2] = l; hr[0] = hr[1]; hr[1] = hr[2]; hr[2] = r;
      const w = this.w;
      this.buf[0][w] = l; this.buf[1][w] = r; this.pk[w] = p;
      // gain target = cukup untuk puncak terbesar dalam jendela lookahead
      let mx = 0; for (let k = 0; k < this.N; k++) if (this.pk[k] > mx) mx = this.pk[k];
      const tgt = mx > ceil ? ceil / mx : 1;
      if (tgt < this.g) this.g = Math.max(tgt, this.g - att); // turun rata selama lookahead → tidak ada klik
      else this.g = tgt + (this.g - tgt) * rel;
      const ri = (w + 1) % this.N; // sampel tertua = tertunda sebesar lookahead
      let ol = this.buf[0][ri] * this.g, or = this.buf[1][ri] * this.g;
      if (ol > ceil) ol = ceil; else if (ol < -ceil) ol = -ceil; // pengaman terakhir
      if (or > ceil) or = ceil; else if (or < -ceil) or = -ceil;
      out[0][i] = ol; if (out[1]) out[1][i] = or;
      this.w = ri;
      if (this.g < this.grMin) this.grMin = this.g;
    }
    if ((this.cnt += n) >= sampleRate / 20) { this.port.postMessage(this.grMin); this.grMin = 1; this.cnt = 0; }
    return true;
  }
}
registerProcessor('klm-tplimit', TpLimiter);

// filter K-weighting BS.1770 (koefisien untuk 48 kHz; laju lain dihitung ulang dari rumus)
function kcoef(fs) {
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan(Math.PI * f0 / fs), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / fs);
  a0 = 1 + K / Q + K * K;
  const h = [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  return [s, h];
}
class Lufs extends AudioWorkletProcessor {
  constructor() {
    super();
    [this.s, this.h] = kcoef(sampleRate);
    this.z = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]; // [ch*2+tahap] → x1 x2 y1 y2
    this.blk = Math.round(sampleRate / 10); this.acc = 0; this.n = 0;
    this.q = []; // daya per 100 ms (30 terakhir untuk short-term)
    this.gates = []; // daya blok 400 ms (langkah 100 ms) untuk integrated
    this.tp = 0; this.tpMax = 0; this.hist = [[0, 0, 0], [0, 0, 0]];
    this.port.onmessage = (e) => { if (e.data === 'reset') { this.gates = []; this.tpMax = 0; } };
  }
  bq(c, z, x) { const y = c[0] * x + c[1] * z[0] + c[2] * z[1] - c[3] * z[2] - c[4] * z[3]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; return y; }
  process(inputs) {
    const inp = inputs[0]; if (!inp || !inp.length) return true;
    const L = inp[0], R = inp[1] || inp[0], n = L.length;
    for (let i = 0; i < n; i++) {
      const l = L[i], r = R[i];
      const kl = this.bq(this.h, this.z[1], this.bq(this.s, this.z[0], l));
      const kr = this.bq(this.h, this.z[3], this.bq(this.s, this.z[2], r));
      this.acc += kl * kl + kr * kr;
      const hl = this.hist[0], hr = this.hist[1];
      const p = Math.max(tp4(hl[0], hl[1], hl[2], l), tp4(hr[0], hr[1], hr[2], r));
      hl[0] = hl[1]; hl[1] = hl[2]; hl[2] = l; hr[0] = hr[1]; hr[1] = hr[2]; hr[2] = r;
      if (p > this.tp) this.tp = p;
      if (++this.n >= this.blk) {
        this.q.push(this.acc / this.n); if (this.q.length > 30) this.q.shift();
        this.acc = 0; this.n = 0;
        const avg = (k) => { const a = this.q.slice(-k); let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };
        const m = avg(4), st = avg(30);
        if (this.q.length >= 4) this.gates.push(m);
        if (this.tp > this.tpMax) this.tpMax = this.tp;
        // integrated: pagar absolut -70 LUFS, lalu pagar relatif -10 LU dari rata-rata blok yang lolos
        const ld = (v) => (v > 0 ? -0.691 + 10 * Math.log10(v) : -Infinity);
        const absG = Math.pow(10, (-70 + 0.691) / 10);
        let s1 = 0, c1 = 0; for (const v of this.gates) if (v > absG) { s1 += v; c1++; }
        let I = -Infinity;
        if (c1) { const relG = (s1 / c1) * 0.1; let s2 = 0, c2 = 0; for (const v of this.gates) if (v > absG && v > relG) { s2 += v; c2++; } if (c2) I = ld(s2 / c2); }
        this.port.postMessage({ m: ld(m), s: ld(st), i: I, tp: this.tp > 0 ? 20 * Math.log10(this.tp) : -Infinity, tpMax: this.tpMax > 0 ? 20 * Math.log10(this.tpMax) : -Infinity, dur: this.gates.length / 10 });
        this.tp = 0;
      }
    }
    return true;
  }
}
registerProcessor('klm-lufs', Lufs);
`;
  const TARGETS = { yt: { v: -14, l: 'YouTube / TikTok (-14 LUFS)' }, fb: { v: -16, l: 'Facebook / podcast (-16 LUFS)' }, ev: { v: -18, l: 'Acara / masjid (-18 LUFS)' }, tv: { v: -23, l: 'TV — EBU R128 (-23 LUFS)' } };
  const LD = KM.loud = { ok: false, m: -Infinity, s: -Infinity, i: -Infinity, tp: -Infinity, tpMax: -Infinity, gr: 0, dur: 0, TARGETS, hist: [] };
  LD.target = () => (TARGETS[KM.settings.loudTarget] || TARGETS.yt).v;
  LD.ceiling = () => (KM.settings.limCeiling != null ? +KM.settings.limCeiling : -1);

  /** dipanggil audio.init setelah bus Master dibuat: pasang meter + ganti limiter dengan versi true-peak */
  LD.attach = async function (A) {
    const ctx = A.ctx;
    if (!ctx.audioWorklet) return;
    try { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))); } catch (e) { console.warn('[KLM] loudness worklet', e); return; }
    try {
      // limiter true-peak menggantikan DynamicsCompressor di jalur "wet"
      const lim = new AudioWorkletNode(ctx, 'klm-tplimit', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      lim.parameters.get('ceiling').value = LD.ceiling();
      lim.parameters.get('release').value = (+KM.settings.limRelease || 150) / 1000;
      lim.port.onmessage = (e) => { if (natLoud()) return; const g = e.data; LD.gr = g < 0.9999 ? 20 * Math.log10(g) : 0; };
      const L = A.limiter;
      if (L && L.src && L.comp) { L.src.connect(lim); lim.connect(L.wet); try { L.src.disconnect(L.comp); } catch (e) {} try { L.comp.disconnect(); } catch (e) {} L.tp = lim; }
      LD.lim = lim;
    } catch (e) { console.warn('[KLM] limiter true-peak', e); }
    try {
      const met = new AudioWorkletNode(ctx, 'klm-lufs', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
      met.port.onmessage = (e) => { if (natLoud()) return; const d = e.data; Object.assign(LD, d); LD.src = 'klm'; LD.hist.push(d.s); if (LD.hist.length > 600) LD.hist.shift(); };
      A.master.mute.connect(met); // = yang dikirim ke rekaman/streaming
      LD.met = met; LD.ok = true;
    } catch (e) { console.warn('[KLM] meter LUFS', e); }
    KM.changed('audio');
  };
  // mixer native aktif: Master dicampur & diukur mesin (event aloud di nengine.js) — meter di tampilan hanya cadangan
  function natLoud() { const N = KM.nengine; return !!(N && N.mixOn && N.mixOn() && N.loudFresh && N.loudFresh()); }
  LD.reset = () => { if (LD.met) LD.met.port.postMessage('reset'); if (KM.nengine && KM.nengine.loudReset) KM.nengine.loudReset(); LD.i = -Infinity; LD.tpMax = -Infinity; LD.dur = 0; };
  LD.setCeiling = (db) => { KM.settings.limCeiling = KM.clamp(+db, -6, 0); KM.saveSettings(); if (LD.lim) LD.lim.parameters.get('ceiling').setTargetAtTime(KM.settings.limCeiling, KM.audio.ctx.currentTime, 0.05); };
  LD.fmt = (v) => (isFinite(v) && v > -70 ? v.toFixed(1) : '—');
})(window.KM);
