/* KLM - inti: namespace, utilitas, state, pengaturan */
'use strict';
window.KM = window.KM || {};
(function (KM) {
  // null/false/undefined tidak boleh tampil sebagai teks "null" (dipakai pola `cond ? el : null`)
  for (const fn of ['replaceChildren', 'append', 'prepend']) {
    const orig = Element.prototype[fn];
    Element.prototype[fn] = function (...kids) { return orig.apply(this, kids.filter((x) => x != null && x !== false)); };
  }
  KM.version = '1.22.0-beta.15';
  KM.isElectron = !!(window.klm && window.klm.isElectron);

  // ---------- event bus ----------
  const listeners = {};
  KM.on = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  KM.emit = (ev, data) => { (listeners[ev] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(ev, e); } }); };

  // ---------- util ----------
  KM.uid = () => Math.random().toString(36).slice(2, 10);
  KM.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  KM.lerp = (a, b, t) => a + (b - a) * t;
  KM.ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  KM.easeOut = (t) => 1 - Math.pow(1 - t, 3);
  KM.now = () => performance.now();
  KM.pad = (n, l = 2) => String(n).padStart(l, '0');
  KM.fmtTime = (sec) => {
    sec = Math.max(0, Math.floor(sec));
    return KM.pad(Math.floor(sec / 3600)) + ':' + KM.pad(Math.floor(sec / 60) % 60) + ':' + KM.pad(sec % 60);
  };
  KM.stamp = () => {
    const d = new Date();
    return d.getFullYear() + KM.pad(d.getMonth() + 1) + KM.pad(d.getDate()) + '-' + KM.pad(d.getHours()) + KM.pad(d.getMinutes()) + KM.pad(d.getSeconds());
  };
  KM.deepClone = (o) => JSON.parse(JSON.stringify(o));
  KM.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** h('div.cls#id', {attrs/on*}, children) */
  KM.h = function (sel, attrs, ...kids) {
    const m = sel.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i) || [];
    const el = document.createElement(m[1] || 'div');
    (m[2] || '').replace(/([.#])([\w-]+)/g, (_, t, n) => { if (t === '.') el.classList.add(n); else el.id = n; });
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') { for (const sk in v) { if (sk.startsWith('--')) el.style.setProperty(sk, v[sk]); else el.style[sk] = v[sk]; } }
      else if (k === 'html') el.innerHTML = v;
      else if (k in el && k !== 'list' && k !== 'type') { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c))); };
    kids.forEach(add);
    return el;
  };
  KM.$ = (s, r) => (r || document).querySelector(s);
  KM.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  // ---------- pengaturan ----------
  const DEFAULT_SETTINGS = {
    width: 1920, height: 1080, fps: 30,
    previewScale: 0.5,
    autoAddCam: true,
    recFormat: 'mp4', recVideoKbps: 12000, recAudioKbps: 192, recFolder: '', recSource: 'master',
    snapFolder: '',
    stream: {
      encoder: 'auto', preset: 'veryfast', videoBitrate: 4500, audioBitrate: 160, abr: false, abrMin: 0, abrMax: 0,
      destinations: [
        { enabled: true, name: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2/', key: '' },
        { enabled: false, name: 'Facebook', url: 'rtmps://live-api-s.facebook.com:443/rtmp/', key: '' },
        { enabled: false, name: 'Custom', url: '', key: '' }
      ]
    },
    tvOut: false, tvKbps: 4000, // Layar TV Masjid: TV boleh menarik langsung dari KLM lewat WebRTC (/klm/whep) — opsional; jalur utama SRT ke gateway
    srt: { mode: 'caller', host: '', port: 9000, latency: 200, passphrase: '', pbkeylen: 16, streamid: '', encoder: 'auto', preset: 'veryfast', videoBitrate: 6000, audioBitrate: 192, audioCodec: 'aac', res: 'same', gop: 1, cbr: true, autoStart: false },
    replay: { source: 'program', seconds: 15, width: 640, height: 360 },
    transitions: [
      { type: 'fade', dur: 500 }, { type: 'merge', dur: 800 }, { type: 'wipe', dur: 700 }, { type: 'zoom', dur: 600 }
    ],
    stingers: [{ inputId: '', cut: 500 }, { inputId: '', cut: 500 }],
    overlayFx: [
      { type: 'fade', dur: 400 }, { type: 'fade', dur: 400 }, { type: 'slide', dur: 500 }, { type: 'zoom', dur: 400 }
    ],
    monitorAudio: true, audioOutDevice: '',
    language: 'id'
  };
  function loadSettings() {
    try {
      const raw = localStorage.getItem('klmmix.settings'); KM.firstRun = !raw;
      const s = JSON.parse(raw || '{}');
      const out = Object.assign(KM.deepClone(DEFAULT_SETTINGS), s);
      out.stream = Object.assign(KM.deepClone(DEFAULT_SETTINGS.stream), s.stream || {});
      out.replay = Object.assign(KM.deepClone(DEFAULT_SETTINGS.replay), s.replay || {});
      out.srt = Object.assign(KM.deepClone(DEFAULT_SETTINGS.srt), s.srt || {});
      return out;
    } catch (e) { return KM.deepClone(DEFAULT_SETTINGS); }
  }
  KM.settings = loadSettings();
  // simpan pengaturan: perubahan langsung berlaku (event 'settings'), penulisan ke disk digabung & dilakukan saat senggang.
  // Dulu tiap geser slider/centang menulis seluruh pengaturan (JSON besar: rundown, logo vertikal, MIDI, …) secara sinkron
  // di thread tampilan → frame mixer tersendat saat mengubah pengaturan.
  let setT = 0, setDirty = false;
  KM.saveSettingsNow = () => { clearTimeout(setT); setT = 0; if (!setDirty) return; setDirty = false; try { localStorage.setItem('klmmix.settings', JSON.stringify(KM.settings)); } catch (e) {} };
  KM.saveSettings = () => {
    setDirty = true;
    if (!setT) setT = setTimeout(() => { setT = 0; (window.requestIdleCallback || ((f) => f()))(KM.saveSettingsNow, { timeout: 1500 }); }, 400);
    KM.emit('settings');
  };
  window.addEventListener('beforeunload', () => KM.saveSettingsNow());
  // buka ulang aplikasi (proses utama langsung keluar tanpa beforeunload) → tulis pengaturan & sesi lebih dulu
  KM.relaunch = () => { KM.saveSettingsNow(); try { KM.ui && KM.ui.autosave(true); } catch (e) {} return window.klm.invoke('app:relaunch'); };
  window.addEventListener('pagehide', () => KM.saveSettingsNow());

  // ---------- state utama ----------
  KM.state = {
    inputs: [],            // daftar input (urutan = nomor input)
    previewId: null,
    programId: null,
    overlays: [0, 1, 2, 3].map(() => ({ inputId: null, phase: 'off', t0: 0 })),
    ftb: { on: false, t0: 0, v: 0 },
    trans: null,           // transisi aktif
    tbar: 0,
    recording: false, streaming: false, multicorder: false,
    externalOn: false
  };

  KM.getInput = (key) => {
    if (key == null || key === '') return null;
    const S = KM.state;
    if (typeof key === 'object') return key;
    const byId = S.inputs.find((i) => i.id === key);
    if (byId) return byId;
    const k = String(key).trim();
    if (/^\d+$/.test(k)) return S.inputs[parseInt(k, 10) - 1] || null;
    const lk = k.toLowerCase();
    return S.inputs.find((i) => (i.title || '').toLowerCase() === lk) || S.inputs.find((i) => (i.title || '').toLowerCase().startsWith(lk)) || null;
  };
  KM.inputNum = (inp) => KM.state.inputs.indexOf(inp) + 1;

  // perubahan state → UI & remote (debounce)
  let changeTimer = null;
  KM.changed = (what) => {
    KM.emit('change', what);
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => KM.emit('change-debounced', what), 60);
  };

  // ---------- toast / notifikasi ----------
  KM.toast = (msg, type = 'info', ms = 2600) => {
    let box = document.getElementById('toasts');
    if (!box) { box = KM.h('div#toasts'); document.body.appendChild(box); }
    const t = KM.h('div.toast.' + type, msg);
    box.appendChild(t);
    setTimeout(() => { t.classList.add('hide'); setTimeout(() => t.remove(), 400); }, ms);
  };

  // ---------- file helper (Electron / browser) ----------
  KM.fileUrl = (p) => '/localfile?p=' + encodeURIComponent(p);
  // Video/audio lokal diputar dari nama host loopback tersendiri (klm-m0…7.localhost = komputer ini). Tiap video yang diputar /
  // di-preload memegang 1 sambungan HTTP selama berjalan, sedangkan Chromium hanya membuka 6 sambungan per host. Dulu semuanya
  // di alamat KLM (127.0.0.1) yang sama dengan panel UTC Acara → beberapa video saja sudah membuat panel, tombol title/lokasi/
  // opening/closing dan jendela UTC menunggu tanpa akhir (kosong / grafis tidak muncul). Hanya elemen crossOrigin="anonymous"
  // (server mengirim izin CORS) yang dipindah, jadi kanvas program tidak pernah "tercemar".
  (function () {
    if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname) || !window.HTMLMediaElement) return;
    const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src'); if (!d || !d.set) return;
    const host = (u) => { let h = 0; for (let i = 0; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) | 0; return 'http://klm-m' + ((h >>> 0) % 8) + '.localhost:' + location.port; };
    KM.mediaUrl = (u) => (typeof u === 'string' && (u.startsWith('/localfile?') || u.startsWith('/uploads/')) ? host(u) + u : u); // juga suara video opening/closing UTC
    Object.defineProperty(HTMLMediaElement.prototype, 'src', { configurable: true, enumerable: d.enumerable, get: d.get,
      set(v) { d.set.call(this, this.crossOrigin === 'anonymous' ? KM.mediaUrl(v) : v); } });
  })();
  KM.pickFiles = (accept, multiple) => new Promise((resolve) => {
    const inp = KM.h('input', { type: 'file', accept: accept || '', multiple: !!multiple, style: { display: 'none' } });
    inp.addEventListener('change', () => {
      const files = Array.from(inp.files || []).map((f) => ({ file: f, name: f.name, path: KM.isElectron ? window.klm.pathOf(f) : '', url: '' }));
      files.forEach((f) => { f.url = f.path ? KM.fileUrl(f.path) : URL.createObjectURL(f.file); });
      inp.remove(); resolve(files);
    });
    document.body.appendChild(inp); inp.click();
    setTimeout(() => { if (document.body.contains(inp)) { /* biarkan */ } }, 60000);
  });
  KM.downloadBlob = (blob, name) => {
    const a = KM.h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  };
  KM.defaultFolder = async (kind) => {
    if (!KM.isElectron) return '';
    if (!KM._appInfo) KM._appInfo = await window.klm.invoke('app:info');
    if (kind === 'rec') return KM.settings.recFolder || (KM._appInfo.videos + '\\KLM');
    if (kind === 'snap') return KM.settings.snapFolder || (KM._appInfo.pictures + '\\KLM');
    return KM._appInfo.documents + '\\KLM';
  };
  KM.joinPath = (a, b) => (a.endsWith('\\') || a.endsWith('/') ? a + b : a + (a.includes('\\') ? '\\' : '/') + b);
})(window.KM);
