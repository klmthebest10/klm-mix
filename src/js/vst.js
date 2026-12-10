/* KLM - host plugin VST asli (VST3 & VST2, versi PC).
 * Setiap plugin berjalan di proses helper terpisah (klm-vsthost.exe) — bila plugin crash, KLM tetap jalan
 * dan suara asli diteruskan. Audio: AudioWorklet 'klm-vst' <-MessagePort-> broker <-pipe-> helper, latensi tetap
 * (blok 256 sampel × 4 ≈ 21 ms @48 kHz); suara kering ikut ditunda agar Mix tidak "comb". */
'use strict';
(function (KM) {
  const V = KM.vst = { ok: false, path: '', insts: new Map(), B: 256 };
  const FX = KM.afx;
  if (!FX) return;

  const CODE = `
  class KlmVst extends AudioWorkletProcessor {
    constructor(o) {
      super();
      const p = (o && o.processorOptions) || {};
      this.B = p.B || 256; this.L = Math.max(1, p.L || 4); this.D = this.B * this.L;
      this.acc = [new Float32Array(this.B), new Float32Array(this.B)]; this.accN = 0; this.seq = 0; this.T = 0;
      this.dry = new Map(); this.wet = new Map(); this.mix = p.mix != null ? p.mix : 1;
      this.link = null; this.under = 0; this.got = 0; this.lastRep = 0; this.warm = false; this.streak = 0; this.Lmax = p.Lmax || 12;
      this.port.onmessage = (e) => {
        const d = e.data || {};
        if (d.port) { if (this.link) try { this.link.close(); } catch (x) {} this.link = d.port; this.wet.clear(); this.warm = false; this.link.onmessage = (ev) => { const m = ev.data; if (m && m.t === 'a') { let w = m.data; if (!(w instanceof Float32Array)) w = ArrayBuffer.isView(w) ? new Float32Array(w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength)) : new Float32Array(w); this.wet.set(m.seq, w); this.got++; this.warm = true; } }; }
        if (d.mix != null) this.mix = d.mix;
        if (d.close) { if (this.link) try { this.link.close(); } catch (x) {} this.link = null; this.dead = true; }
      };
    }
    process(inputs, outputs) {
      const inp = inputs[0] || [], out = outputs[0], n = out[0].length, B = this.B;
      const i0 = inp[0], i1 = inp[1] || inp[0];
      if (i0) { this.acc[0].set(i0, this.accN); this.acc[1].set(i1, this.accN); } else { this.acc[0].fill(0, this.accN, this.accN + n); this.acc[1].fill(0, this.accN, this.accN + n); }
      const P = this.T - this.D;
      if (P < 0) { for (const o of out) o.fill(0); }
      else {
        const k = Math.floor(P / B), off = P - k * B, w = this.wet.get(k), dr = this.dry.get(k), m = this.mix, dm = 1 - m;
        for (let c = 0; c < out.length; c++) {
          const o = out[c], cc = c > 1 ? 1 : c;
          if (!dr) { o.fill(0); continue; }
          const db = cc * B + off;
          if (w && w.length >= 2 * B) { const wb = cc * B + off; for (let i = 0; i < n; i++) o[i] = w[wb + i] * m + dr[db + i] * dm; }
          else if (w && w.length >= B) { for (let i = 0; i < n; i++) o[i] = w[off + i] * m + dr[db + i] * dm; }
          else for (let i = 0; i < n; i++) o[i] = dr[db + i];
        }
        // latensi adaptif: bila blok olahan terlambat (PC sibuk), tambah tunda 1 blok (sekali tersendat, lalu stabil)
        if (!w && this.link && this.warm) { this.under++; if (++this.streak >= 2 && this.L < this.Lmax) { this.L++; this.D = B * this.L; this.streak = 0; } } else if (w) this.streak = 0;
        if (off + n >= B) { const old = k - 16; this.wet.delete(old); this.dry.delete(old); if (this.wet.size > 64 || this.dry.size > 64) { for (const key of this.wet.keys()) if (key < old) this.wet.delete(key); for (const key of this.dry.keys()) if (key < old) this.dry.delete(key); } }
      }
      this.accN += n; this.T += n;
      if (this.accN >= B) {
        const blk = new Float32Array(2 * B); blk.set(this.acc[0], 0); blk.set(this.acc[1], B);
        this.dry.set(this.seq, blk);
        if (this.link) try { this.link.postMessage({ t: 'p', seq: this.seq, n: B, ch: 2, data: blk }); } catch (x) {}
        this.seq++; this.accN = 0;
      }
      if (currentTime - this.lastRep > 2) { this.lastRep = currentTime; this.port.postMessage({ stat: { under: this.under, got: this.got, L: this.L } }); }
      return !this.dead;
    }
  }
  registerProcessor('klm-vst', KlmVst);`;

  // port dari proses utama (lewat preload) → AudioWorklet yang menunggu
  const waitingPorts = new Map();
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || !e.data.klmVstPort || !e.ports || !e.ports[0]) return;
    const inst = V.insts.get(e.data.klmVstPort);
    if (inst && inst.node) inst.node.port.postMessage({ port: e.ports[0] }, [e.ports[0]]);
    else waitingPorts.set(e.data.klmVstPort, e.ports[0]);
  });

  const inv = (ch, ...a) => window.klm.invoke(ch, ...a);
  const label = (it) => (it && it.params && it.params.name) || 'Plugin VST';
  const listeners = new Set();
  const notify = () => { listeners.forEach((f) => { try { f(); } catch (e) {} }); };
  V.onChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

  function saveOwner(item) {
    // simpan ke tempat item berada (rak master → pengaturan; rak input → proyek/autosave)
    if ((KM.settings.masterFx || []).includes(item)) KM.saveSettings();
    KM.changed('audio');
  }
  async function pullState(inst) {
    if (!inst || inst.status !== 'ok') return;
    clearTimeout(inst.dirtyT); inst.dirtyT = 0;
    try { const b64 = inst.native ? await natAsk('vstget ' + inst.id) : await inv('vst:get-state', inst.id); if (typeof b64 === 'string' && b64.length) { inst.item.state = b64; saveOwner(inst.item); } } catch (e) {}
  }
  V.flush = async () => { await Promise.all([...V.insts.values()].filter((i) => i.dirtyT).map(pullState)); };

  function spawn(inst) {
    const it = inst.item;
    inst.id = it.id + '-' + KM.uid();
    inst.status = 'loading'; inst.error = ''; inst.editor = false; inst.info = null;
    V.insts.set(inst.id, inst);
    const wp = waitingPorts.get(inst.id); if (wp) { waitingPorts.delete(inst.id); inst.node.port.postMessage({ port: wp }, [wp]); }
    const id = inst.id;
    inv('vst:create', { id, path: it.params.path, format: it.params.format, sr: inst.ctx.sampleRate, block: V.B, title: label(it) + ' — KLM' }).then(async (info) => {
      if (inst.id !== id) return;
      inst.info = info || { ok: false, error: 'tidak ada jawaban' };
      if (!inst.info.ok) { inst.status = 'error'; inst.error = inst.info.error || 'gagal'; KM.toast('Plugin "' + label(it) + '" gagal dimuat: ' + inst.error, 'warn', 6000); notify(); return; }
      if (it.state) { try { await inv('vst:set-state', id, it.state); } catch (e) { console.warn('vst state', e); } }
      if (inst.id !== id) return;
      if (!it.params.vendor && inst.info.vendor) it.params.vendor = inst.info.vendor;
      inst.status = 'ok'; notify();
      if (inst.openEditorWhenReady) { inst.openEditorWhenReady = false; V.editor(inst, 1); }
    }).catch((e) => { if (inst.id === id) { inst.status = 'error'; inst.error = e.message; notify(); } });
  }
  function kill(inst) {
    V.insts.delete(inst.id);
    clearTimeout(inst.dirtyT);
    if (V.ok) try { inv('vst:destroy', inst.id).catch(() => {}); } catch (e) {}
  }
  V.reload = (inst) => { if (!inst || !V.ok) return; if (inst.native) { natKill(inst); natSpawn(inst); notify(); return; } kill(inst); spawn(inst); notify(); };
  V.editor = (inst, mode) => { if (!inst) return; if (inst.status === 'loading') { inst.openEditorWhenReady = true; return; } if (inst.status === 'ok') { if (inst.native) ncmd('vsted ' + inst.id + ' ' + (mode == null ? 2 : mode | 0)); else inv('vst:editor', inst.id, mode == null ? 2 : mode); } };
  V.params = (inst) => (inst && inst.status === 'ok' ? (inst.native ? natAsk('vstplist ' + inst.id).then((h) => { try { return JSON.parse(unhex(h)); } catch (e) { return []; } }) : inv('vst:params', inst.id)) : Promise.resolve([]));
  V.setParam = (inst, pid, v) => { if (inst && inst.status === 'ok') { if (inst.native) ncmd('vstpar ' + inst.id + ' ' + (pid >>> 0) + ' ' + (+v || 0)); else inv('vst:set-param', inst.id, pid, v); clearTimeout(inst.dirtyT); inst.dirtyT = setTimeout(() => pullState(inst), 700); } };

  // ---------------- plugin dijalankan mesin native (Tahap 1) ----------------
  // Rak efek yang dicampur mesin memakai helper klm-vsthost yang dijalankan mesin sendiri (audio tidak lewat tampilan).
  const nat = V.nat = new Map(); // item.id → instance
  const ncmd = (l) => { const N = KM.nengine; if (N && N.cmdRaw) N.cmdRaw(l); };
  const hex = (t) => (KM.afx && KM.afx.hex ? KM.afx.hex(t) : '');
  const unhex = (h) => { const b = new Uint8Array((h || '').length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return new TextDecoder().decode(b); };
  const asks = new Map(); let askN = 1;
  function natAsk(line) { return new Promise((res, rej) => { const rid = 'r' + (askN++); const t = setTimeout(() => { asks.delete(rid); rej(new Error('mesin tidak menjawab')); }, 8000); asks.set(rid, { res, rej, t, buf: '' }); ncmd(line + ' ' + rid); }); }
  V.nativeOn = () => !!(V.ok && V.path && KM.isElectron && KM.nengine && KM.nengine.mixOn && KM.nengine.mixOn());
  function natSpawn(inst) {
    const it = inst.item; inst.id = it.id + '-' + KM.uid(); inst.status = 'loading'; inst.error = ''; inst.editor = false; inst.info = null;
    V.insts.set(inst.id, inst);
    ncmd('vstnew ' + inst.id + ' ' + hex(V.path) + ' ' + hex(it.params.path || '') + ' ' + (it.params.format || '-') + ' ' + hex(label(it) + ' — KLM'));
  }
  function natKill(inst) { V.insts.delete(inst.id); clearTimeout(inst.dirtyT); ncmd('vstdel ' + inst.id); }
  /** id instance mesin untuk item VST ini (dibuat bila belum ada) — dipanggil saat rak dikirim ke mesin */
  V.nativeEnsure = function (item) {
    let inst = nat.get(item.id);
    if (inst && inst.item.params.path !== item.params.path) { natKill(inst); nat.delete(item.id); inst = null; }
    if (!inst) { inst = { item, native: true, stat: null }; nat.set(item.id, inst); natSpawn(inst); if (V.openWhenReady.delete(item.id)) inst.openEditorWhenReady = true; notify(); }
    inst.item = item; inst.seen = performance.now();
    return inst.id;
  };
  V.openWhenReady = new Set();
  V.nativeReset = () => { for (const inst of nat.values()) V.insts.delete(inst.id); nat.clear(); notify(); }; // mesin dijalankan ulang → helper ikut berhenti
  setInterval(() => { const t = performance.now(); for (const [k, inst] of nat) if (t - (inst.seen || 0) > 3000) { natKill(inst); nat.delete(k); notify(); } }, 1500);
  /** instance (tampilan atau mesin) untuk item VST di rak ini */
  V.instFor = (rack, item) => { const w = rack && rack.inst && rack.inst.get(item.id); return (w && w.core && w.core.vst) || nat.get(item.id) || null; };
  async function natLoadState(inst) {
    const it = inst.item; if (!it.state) return true;
    const bin = atob(it.state); let h = ''; for (let i = 0; i < bin.length; i++) h += bin.charCodeAt(i).toString(16).padStart(2, '0');
    for (let i = 0; i < h.length; i += 3600) ncmd('vstld ' + inst.id + ' ' + h.slice(i, i + 3600));
    try { return (await natAsk('vstldend ' + inst.id)) === '1'; } catch (e) { return false; }
  }
  /** event plugin dari mesin */
  V.engEv = function (t, rest) {
    const sp = rest.indexOf(' '), a = sp < 0 ? rest : rest.slice(0, sp), b = sp < 0 ? '' : rest.slice(sp + 1);
    if (t === 'vststate' || t === 'vstplc') { const q = asks.get(a); if (q) q.buf += b; return; }
    if (t === 'vststend' || t === 'vstplist' || t === 'vstok' || t === 'vstfail') {
      const q = asks.get(a); if (!q) return; asks.delete(a); clearTimeout(q.t);
      if (t === 'vstfail') q.rej(new Error('plugin tidak aktif')); else q.res(t === 'vstok' ? b : q.buf); return;
    }
    const inst = V.insts.get(a); if (!inst || !inst.native) return;
    if (t === 'vstinfo') {
      let info; try { info = JSON.parse(unhex(b)); } catch (e) { info = { ok: false, error: 'info rusak' }; }
      inst.info = info;
      if (!info.ok) { inst.status = 'error'; inst.error = info.error || 'gagal'; KM.toast('Plugin "' + label(inst.item) + '" gagal dimuat: ' + inst.error, 'warn', 6000); notify(); return; }
      const id = inst.id;
      natLoadState(inst).then(() => { if (inst.id !== id) return; if (!inst.item.params.vendor && info.vendor) inst.item.params.vendor = info.vendor; inst.status = 'ok'; notify(); if (inst.openEditorWhenReady) { inst.openEditorWhenReady = false; V.editor(inst, 1); } });
    } else if (t === 'vstdirty') { clearTimeout(inst.dirtyT); inst.dirtyT = setTimeout(() => pullState(inst), 700); }
    else if (t === 'vsteditor') { inst.editor = b === '1'; if (!inst.editor) pullState(inst); notify(); }
    else if (t === 'vstexit') {
      V.insts.delete(inst.id);
      if (inst.status === 'ok' || inst.status === 'loading') { inst.status = 'crash'; inst.error = 'plugin berhenti (kode ' + b + ')'; KM.toast('Plugin "' + label(inst.item) + '" berhenti — suara asli diteruskan. Buka Efek audio → Muat ulang.', 'warn', 7000); }
      notify();
    }
  };
  V.find = (item) => [...V.insts.values()].find((i) => i.item === item || i.item.id === item.id) || null;

  if (window.klm && window.klm.on) {
    window.klm.on('vst:event', (ev) => {
      const inst = V.insts.get(ev.id); if (!inst) return;
      if (ev.type === 'dirty') { clearTimeout(inst.dirtyT); inst.dirtyT = setTimeout(() => pullState(inst), 700); }
      else if (ev.type === 'editor') { inst.editor = !!ev.open; if (!ev.open) pullState(inst); notify(); }
      else if (ev.type === 'exit') {
        V.insts.delete(inst.id);
        if (inst.status === 'ok' || inst.status === 'loading') {
          inst.status = 'crash'; inst.error = 'plugin berhenti' + (ev.code != null ? ' (kode ' + ev.code + ')' : '');
          KM.toast('Plugin "' + label(inst.item) + '" berhenti — suara asli diteruskan. Buka Efek audio → Muat ulang.', 'warn', 7000);
        }
        notify();
      }
    });
  }

  FX.defs.vst = {
    id: 'vst', name: 'Plugin VST (PC)', cat: 'Plugin PC', hidden: true, selfMix: true, native: true, params: [], desc: 'Plugin VST3/VST2 asli yang terpasang di PC',
    ensure: async (ctx) => { await V.ready(); return FX.addWorklet(ctx, CODE); },
    make(ctx, params, item) {
      const node = new AudioWorkletNode(ctx, 'klm-vst', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
        processorOptions: { B: V.B, L: KM.clamp((KM.settings.vstBlocks | 0) || 4, 2, 16), mix: item ? KM.clamp(+item.mix, 0, 1) : 1 } });
      const inst = { item: item || { id: KM.uid(), params: params || {} }, node, ctx, stat: null };
      node.port.onmessage = (e) => { if (e.data && e.data.stat) inst.stat = e.data.stat; };
      if (V.ok) spawn(inst); else { inst.status = 'error'; inst.error = 'Host VST tidak tersedia di instalasi ini'; }
      return {
        input: node, output: node, vst: inst,
        set() {}, setMix(m) { node.port.postMessage({ mix: m }); },
        setItem(x) { inst.item = x; },
        destroy() { kill(inst); try { node.port.postMessage({ close: true }); } catch (e) {} notify(); }
      };
    }
  };

  /** item rak baru dari hasil pindai PC */
  V.newItem = (pl) => ({ id: 'fx' + Math.random().toString(36).slice(2, 9), type: 'vst', on: true, mix: 1, params: { path: pl.path, name: pl.name, format: pl.format, vendor: pl.vendor || '' } });
  V.supports = (pl) => V.ok && (pl.format === 'VST3' || pl.format === 'VST2') && !pl.x86 && pl.cat !== 'Instrumen';

  let readyP = null;
  V.ready = V.init = () => readyP || (readyP = (async () => {
    if (!(KM.isElectron && window.klm && window.klm.invoke)) return false;
    try { const r = await inv('vst:available'); V.ok = !!r.ok; V.path = r.path || ''; } catch (e) { V.ok = false; }
    return V.ok;
  })());
  V.stats = () => [...V.insts.values()].map((i) => ({ name: label(i.item), status: i.status, editor: i.editor, under: i.stat && i.stat.under, got: i.stat && i.stat.got, mesin: !!i.native }));
})(window.KM);
