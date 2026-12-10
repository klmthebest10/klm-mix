/* KLM — Tahap 2 "semua input native": pemutar media maya untuk input Video, Video dari URL dan Daftar Putar.
   Selama mesin native aktif, jam putar (play / jeda / lompat / loop / kecepatan / tanda masuk-keluar) dipegang objek ini dan
   dikirim ke mesin (perintah vt, lihat nengine.js mediaSync). Gambar & suara HANYA didekode mesin — elemen <video> di tampilan
   tidak memuat file sama sekali (dulu file yang sama didekode dua kali: oleh mesin dan oleh peramban).
   Elemen <video> asli baru dimuat bila mesin tidak bisa: mesin mati lebih dari ±25 dtk, codec ditolak Windows, aplikasi
   versi web (tanpa Electron). Antarmuka objek ini meniru HTMLVideoElement (currentTime, duration, paused, ended, loop,
   playbackRate, play(), pause(), event "ended" / "timeupdate" / "loadeddata" …) sehingga kode KLM lain tidak perlu berubah. */
'use strict';
(function (KM) {
  const all = new Set();
  const now = () => performance.now();
  const EV = ['loadedmetadata', 'loadeddata', 'canplay', 'play', 'playing', 'pause', 'ended', 'error', 'timeupdate', 'seeking', 'seeked', 'ratechange', 'durationchange'];

  class NMedia extends EventTarget {
    constructor(kind) {
      super();
      this.isNMedia = true; this.tagName = this.nodeName = kind === 'audio' ? 'AUDIO' : 'VIDEO'; this._kind = kind === 'audio' ? 'audio' : 'video';
      this._el = null; this._src = ''; this._loop = false; this._rate = 1; this._muted = false; this._vol = 1;
      this._paused = true; this._t0 = 0; this._w0 = now(); this._dur = NaN; this._ended = false; this._rs = 0; this._vw = 0; this._vh = 0;
      this._mode = ''; this._fail = ''; this._tuAt = 0; this.autoplay = false; this.preload = 'auto'; this.crossOrigin = 'anonymous';
      this.playsInline = true; this.disablePictureInPicture = true; this.error = null; this.style = {}; this.srcObject = null;
      all.add(this);
      this._pick();
    }
    // ---- mode: 'eng' (mesin mendekode, jam di sini) atau 'el' (elemen <video> biasa) ----
    _engOk() { const N = KM.nengine; return !!(this._src && !this._fail && N && N.engVideo && N.engVideo(this._src)); }
    _pick() {
      const want = this._engOk() ? 'eng' : this._src ? 'el' : this._mode || 'eng';
      if (want === this._mode) return;
      const was = this._mode; this._mode = want;
      if (want === 'eng') {
        if (was === 'el' && this._el) { // elemen → mesin: posisi & status putar diambil alih, file di elemen dilepas
          const e = this._el; this._t0 = e.currentTime || 0; this._paused = e.paused; this._w0 = now();
          if (e.duration > 0 && isFinite(e.duration)) this._dur = e.duration;
          try { e.pause(); e.removeAttribute('src'); e.load(); } catch (x) {}
        }
        this._rs = this._src ? Math.max(1, this._rs >= 4 ? 4 : 1) : 0;
      } else if (want === 'el') { // mesin tidak bisa → elemen memuat file mulai dari posisi sekarang
        const t = this.currentTime, p = this._paused, e = this._real();
        e.loop = this._loop; e.playbackRate = this._rate; e.muted = this._muted; e.volume = this._vol;
        e._nmT = t; e._nmPlay = !p;
        if (e.getAttribute('src') !== this._src) { e.src = this._src; try { e.load(); } catch (x) {} }
        else { try { if (t > 0.05) e.currentTime = t; if (!p) e.play().catch(() => {}); } catch (x) {} }
      }
    }
    _real() {
      if (this._el) return this._el;
      const e = this._el = document.createElement(this._kind);
      e.playsInline = true; e.preload = 'auto'; e.crossOrigin = 'anonymous'; e.disablePictureInPicture = true; e.style.cssText = 'width:2px;height:2px';
      try { (KM.mediaPool ? KM.mediaPool() : document.body).appendChild(e); } catch (x) {}
      e.addEventListener('loadedmetadata', () => { if (e._nmT > 0.05) { try { e.currentTime = e._nmT; } catch (x) {} } if (e._nmPlay) e.play().catch(() => {}); e._nmT = 0; e._nmPlay = false; });
      for (const t of EV) e.addEventListener(t, (ev) => { if (this._mode === 'el') { if (t === 'error') this.error = e.error; this.dispatchEvent(new Event(t)); } });
      return e;
    }
    /** elemen asli (mis. untuk ditangkap AudioContext saat mesin tidak membawa suaranya) */
    realEl() { return this._real(); }
    get engine() { return this._mode === 'eng'; }
    // ---- dipanggil nengine.js tiap frame untuk entri media yang sedang tampil: status mesin → objek ini ----
    _engSync(m) {
      if (this._mode !== 'eng' || !m) return;
      if (m.ok && this._rs < 4) {
        this._vw = m.w || 0; this._vh = m.h || 0;
        if (m.dur > 0) { this._dur = m.dur; this.dispatchEvent(new Event('durationchange')); }
        this._rs = 4; ['loadedmetadata', 'loadeddata', 'canplay'].forEach((t) => this.dispatchEvent(new Event(t)));
        if (this.autoplay && this._paused) this.play();
      }
      if (m.failed || (m.err && !m.ok)) { this._fail = m.err || 'gagal'; this._pick(); } // codec ditolak mesin → peramban mencoba
      // durasi tidak diketahui mesin (mis. MP4 terfragmentasi hasil rekaman): baca metadata saja dengan elemen sementara,
      // atau pakai posisi akhir file yang dilaporkan mesin
      if (this._rs >= 4 && !(this._dur > 0)) {
        if (m.endPts > 0) { this._dur = m.endPts + 0.04; this.dispatchEvent(new Event('durationchange')); }
        else if (!this._probing && this._src) this._probe();
      }
    }
    _probe() {
      this._probing = true; const src = this._src, e = document.createElement(this._kind); e.preload = 'metadata'; e.muted = true; e.crossOrigin = 'anonymous';
      const done = () => { try { e.removeAttribute('src'); e.load(); } catch (x) {} };
      e.addEventListener('loadedmetadata', () => { if (this._src === src && isFinite(e.duration) && e.duration > 0 && !(this._dur > 0)) { this._dur = e.duration; this.dispatchEvent(new Event('durationchange')); } done(); }, { once: true });
      e.addEventListener('error', done, { once: true });
      e.src = src;
    }
    _tick() {
      this._pick();
      // mesin baru membuka file saat dipakai: durasi untuk antarmuka (garis waktu, stinger, sisa waktu) dibaca dari metadata saja
      if (this._mode === 'eng' && this._src && !(this._dur > 0) && !this._probing && now() - (this._srcAt || 0) > 1200) this._probe();
      if (this._mode !== 'eng' || this._paused) return;
      const d = this._dur, c = this._raw();
      if (d > 0 && c >= d) {
        if (this._loop && d > 0.5) { this._t0 = c % d; this._w0 = now(); this.dispatchEvent(new Event('seeked')); }
        else { this._t0 = d; this._paused = true; this._ended = true; this.dispatchEvent(new Event('timeupdate')); this.dispatchEvent(new Event('pause')); this.dispatchEvent(new Event('ended')); return; }
      }
      if (now() - this._tuAt > 240) { this._tuAt = now(); this.dispatchEvent(new Event('timeupdate')); }
    }
    _raw() { return this._paused ? this._t0 : this._t0 + (now() - this._w0) / 1000 * this._rate; }
    // ---- antarmuka HTMLMediaElement ----
    get currentTime() {
      if (this._mode === 'el' && this._el) return this._el.currentTime;
      let c = this._raw(); const d = this._dur;
      if (d > 0) { if (this._loop && d > 0.5) c = c % d; else c = Math.min(c, d); }
      return Math.max(0, c);
    }
    set currentTime(t) {
      t = Math.max(0, +t || 0);
      if (this._mode === 'el' && this._el) { this._el.currentTime = t; return; }
      if (this._dur > 0) t = Math.min(t, this._dur);
      this._t0 = t; this._w0 = now(); this._ended = false;
      this.dispatchEvent(new Event('seeking')); this.dispatchEvent(new Event('seeked')); this.dispatchEvent(new Event('timeupdate'));
    }
    get duration() { return this._mode === 'el' && this._el ? this._el.duration : this._dur; }
    get paused() { return this._mode === 'el' && this._el ? this._el.paused : this._paused; }
    get ended() { return this._mode === 'el' && this._el ? this._el.ended : this._ended; }
    get readyState() { return this._mode === 'el' && this._el ? this._el.readyState : this._rs; }
    get videoWidth() { return this._mode === 'el' && this._el ? this._el.videoWidth : this._vw; }
    get videoHeight() { return this._mode === 'el' && this._el ? this._el.videoHeight : this._vh; }
    get buffered() { return this._mode === 'el' && this._el ? this._el.buffered : { length: 0, start: () => 0, end: () => 0 }; }
    get loop() { return this._loop; }
    set loop(v) { this._loop = !!v; if (this._el) this._el.loop = this._loop; }
    get playbackRate() { return this._rate; }
    set playbackRate(r) { r = +r || 1; if (this._mode === 'eng') { this._t0 = this._raw(); this._w0 = now(); } this._rate = r; if (this._el) this._el.playbackRate = r; this.dispatchEvent(new Event('ratechange')); }
    get muted() { return this._muted; }
    set muted(v) { this._muted = !!v; if (this._el) this._el.muted = this._muted; }
    get volume() { return this._vol; }
    set volume(v) { this._vol = +v; if (this._el) this._el.volume = this._vol; }
    get src() { return this._src; }
    set src(u) {
      u = String(u || ''); this._src = u; this._fail = ''; this._probing = false; this._srcAt = now(); this._t0 = 0; this._w0 = now(); this._ended = false; this._dur = NaN; this._vw = this._vh = 0; this.error = null;
      this._rs = u && this._mode === 'eng' ? 1 : 0;
      this._mode = ''; this._pick();
      if (this._mode === 'eng' && this._el && this._el.getAttribute('src')) { try { this._el.pause(); this._el.removeAttribute('src'); this._el.load(); } catch (x) {} }
    }
    getAttribute(k) { return k === 'src' ? this._src || null : null; }
    removeAttribute(k) { if (k === 'src') { this._src = ''; this._rs = 0; this._paused = true; if (this._el) { try { this._el.removeAttribute('src'); } catch (x) {} } } }
    load() { if (this._mode === 'el' && this._el) { this._el.load(); return; } this._t0 = 0; this._w0 = now(); this._ended = false; if (this._src) this._rs = Math.max(this._rs, 1); }
    play() {
      if (this._mode === 'el' && this._el) return this._el.play();
      if (this._ended || (this._dur > 0 && this._t0 >= this._dur && !this._loop)) this._t0 = 0;
      if (this._paused) { this._paused = false; this._ended = false; this._w0 = now(); this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')); }
      return Promise.resolve();
    }
    pause() {
      if (this._mode === 'el' && this._el) { this._el.pause(); return; }
      if (!this._paused) { this._t0 = this._raw(); if (this._dur > 0) this._t0 = this._loop && this._dur > 0.5 ? this._t0 % this._dur : Math.min(this._t0, this._dur); this._paused = true; this.dispatchEvent(new Event('pause')); }
    }
    remove() { all.delete(this); if (this._el) { try { this._el.pause(); this._el.removeAttribute('src'); this._el.load(); this._el.remove(); } catch (x) {} this._el = null; } }
    setSinkId(id) { return this._el && this._el.setSinkId ? this._el.setSinkId(id) : Promise.resolve(); }
  }
  KM.NMedia = NMedia;
  KM.nmediaAll = all;
  setInterval(() => { for (const m of all) { try { m._tick(); } catch (e) {} } }, 50);
})(window.KM);
