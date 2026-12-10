/* KLM - Media Hub (proses Node): semua pekerjaan ffmpeg & perangkat jaringan
 *  - Input stream masuk: RTMP/RTMPS, SRT, RTSP (CCTV/kamera IP), HLS/HTTP, UDP — mode tarik atau menerima (listener)
 *    → ffmpeg (copy H.264 = sangat ringan, atau transcode) → fragmented MP4 → mixer lewat MSE
 *  - Output streaming (RTMP/SRT multi-tujuan) & output NDI lewat WebSocket /hub/out
 *  - Deteksi encoder hardware (NVENC / QuickSync / AMF), kontrol PTZ, NDI (proses terpisah)
 * Hanya bisa diakses dari PC sendiri (loopback).
 */
'use strict';
const { spawn, fork } = require('child_process');
const path = require('path');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const { buildSourceArgs, buildSinkArgs, buildSrtArgs, srtUrl } = require('./ffmpeg-args');
const ptz = require('./ptz');

let cfgFn = () => ({});
function ffmpegPath() {
  const c = cfgFn() || {};
  if (c.ffmpegPath && fs.existsSync(c.ffmpegPath)) return c.ffmpegPath;
  try { const p = require('ffmpeg-static'); if (p) return p.replace('app.asar', 'app.asar.unpacked'); } catch (e) {}
  return 'ffmpeg';
}

// ====================== MP4 box parser ======================
function codecFromInit(init) {
  let v = '';
  const i = init.indexOf('avcC');
  if (i > 0) v = 'avc1.' + [init[i + 5], init[i + 6], init[i + 7]].map((x) => x.toString(16).padStart(2, '0')).join('');
  else if (init.indexOf('hvcC') > 0) v = 'hvc1.1.6.L120.90';
  const a = init.indexOf('mp4a') > 0 ? 'mp4a.40.2' : '';
  return [v, a].filter(Boolean).join(', ');
}

// ====================== INPUT STREAM ======================
const ins = new Map(); // id -> state
function inState(id) {
  let s = ins.get(id);
  if (!s) { s = { id, subs: new Set(), init: null, codec: '', status: 'idle', log: '', buf: Buffer.alloc(0), gen: 0, lastKey: null }; ins.set(id, s); }
  return s;
}
/** potong aliran fMP4 menjadi kotak (ftyp/moov = init, moof+mdat = fragmen) */
function feed(s, chunk) {
  s.buf = s.buf.length ? Buffer.concat([s.buf, chunk]) : chunk;
  for (;;) {
    if (s.buf.length < 8) return;
    let size = s.buf.readUInt32BE(0);
    const type = s.buf.toString('latin1', 4, 8);
    if (size === 1 && s.buf.length >= 16) size = Number(s.buf.readBigUInt64BE(8));
    if (size < 8 || size > 200e6) { s.buf = Buffer.alloc(0); return; }
    if (s.buf.length < size) return;
    const box = s.buf.subarray(0, size); s.buf = s.buf.subarray(size);
    if (type === 'ftyp') { s.init = Buffer.from(box); s.gen++; }
    else if (type === 'moov') {
      s.init = Buffer.concat([s.init || Buffer.alloc(0), box]);
      s.codec = codecFromInit(s.init); s.status = 'live';
      for (const r of s.subs) { try { r.end(); } catch (e) {} } s.subs.clear(); // klien sambung ulang dengan init baru
    } else if (type === 'moof') s.pending = Buffer.from(box);
    else if (type === 'mdat' && s.pending) {
      const frag = Buffer.concat([s.pending, box]); s.pending = null;
      for (const r of s.subs) { if (r.writableLength < 8e6) r.write(frag); }
    }
  }
}

function inArgs(o) {
  let url = String(o.url || '').trim();
  const a = ['-hide_banner', '-loglevel', 'warning', '-fflags', 'nobuffer+genpts+discardcorrupt', '-flags', 'low_delay', '-probesize', '500000', '-analyzeduration', '1000000'];
  if (o.listen) {
    if (/^rtmp/i.test(url) || !url) { a.push('-listen', '1', '-timeout', '-1'); if (!url) url = 'rtmp://0.0.0.0:1935/live/klm'; }
    if (/^srt/i.test(url) && !/mode=listener/.test(url)) url += (url.includes('?') ? '&' : '?') + 'mode=listener';
  }
  if (/^rtsp/i.test(url)) a.push('-rtsp_transport', o.udp ? 'udp' : 'tcp');
  if (/^srt/i.test(url) && !/latency=/.test(url)) url += (url.includes('?') ? '&' : '?') + 'latency=' + ((o.latency || 120) * 1000);
  if (/^https?:.*\.m3u8/i.test(url)) a.push('-live_start_index', '-1');
  else if (!o.listen && /^(https?:|file:|[a-zA-Z]:[\\/]|\/)/.test(url)) a.push('-re', '-stream_loop', '-1'); // file biasa: putar real-time & ulang
  a.push('-i', url);
  if (o.mode === 'transcode') {
    a.push('-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '30', '-pix_fmt', 'yuv420p', '-vf', 'scale=-2:\'min(ih,1080)\'');
  } else a.push('-c:v', 'copy');
  a.push('-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2');
  a.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', String((o.frag || 100) * 1000), 'pipe:1');
  return a;
}
function inStart(o) {
  const s = inState(o.id);
  inStop(o.id, true);
  s.opts = o; s.stopped = false; s.status = o.listen ? 'menunggu' : 'menyambung'; s.init = null; s.codec = '';
  const run = () => {
    if (s.stopped) return;
    let p;
    try { p = spawn(ffmpegPath(), inArgs(o), { windowsHide: true }); } catch (e) { s.status = 'error'; s.log = e.message; return; }
    s.proc = p; s.buf = Buffer.alloc(0);
    p.stdout.on('data', (c) => feed(s, c));
    p.stderr.on('data', (d) => { s.log = (s.log + d.toString()).slice(-3000); });
    p.on('error', (e) => { s.log += '\n' + e.message; });
    const t0 = Date.now();
    p.on('close', () => {
      s.proc = null;
      if (s.stopped) return;
      const quick = Date.now() - t0 < 3000;
      s.fails = quick ? (s.fails || 0) + 1 : 0;
      if (/address already in use|bind failed|Cannot assign/i.test(s.log)) s.status = 'error';
      else s.status = o.listen ? 'menunggu' : 'terputus';
      // sambung ulang otomatis, makin lama bila gagal terus (hemat CPU)
      setTimeout(run, Math.min(10000, (o.listen ? 300 : 1500) * Math.pow(2, Math.min(s.fails, 5))));
    });
  };
  if (o.source === 'ndi') { s.status = 'menyambung'; ndi.call({ cmd: 'recv', id: o.id, source: o.ndiName, opts: { low: o.ndiLow } }).then((r) => { if (!r.ok) { s.status = 'error'; s.log = r.msg; } }); }
  else run();
  return { ok: true };
}
function inStop(id, keep) {
  const s = ins.get(id); if (!s) return { ok: true };
  s.stopped = true;
  if (s.proc) { try { s.proc.kill('SIGKILL'); } catch (e) {} s.proc = null; }
  if (s.opts && s.opts.source === 'ndi') ndi.call({ cmd: 'recv-stop', id });
  for (const r of s.subs) { try { r.end(); } catch (e) {} } s.subs.clear();
  s.status = 'idle';
  if (!keep) ins.delete(id);
  return { ok: true };
}

// ====================== ENCODER HARDWARE ======================
let encCache = null;
function detectEncoders() {
  if (encCache) return encCache;
  const test = (enc) => new Promise((res) => {
    let p; try { p = spawn(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:r=30', '-frames:v', '10', '-c:v', enc, '-f', 'null', '-'], { windowsHide: true }); } catch (e) { return res(false); }
    const t = setTimeout(() => { try { p.kill(); } catch (e) {} res(false); }, 8000);
    p.on('close', (c) => { clearTimeout(t); res(c === 0); }); p.on('error', () => { clearTimeout(t); res(false); });
  });
  encCache = (async () => {
    const out = { ffmpeg: ffmpegPath(), x264: await test('libx264') };
    for (const [k, e] of [['nvenc', 'h264_nvenc'], ['qsv', 'h264_qsv'], ['amf', 'h264_amf']]) out[k] = await test(e);
    out.best = out.nvenc ? 'nvenc' : out.qsv ? 'qsv' : out.amf ? 'amf' : 'x264';
    // KLM Native N2: codec live baru (Enhanced RTMP: YouTube menerima HEVC & AV1) — encoder GPU yang benar-benar jalan di PC ini
    for (const [k, e] of [['hevc_nvenc', 'hevc_nvenc'], ['hevc_qsv', 'hevc_qsv'], ['hevc_amf', 'hevc_amf'], ['av1_nvenc', 'av1_nvenc'], ['av1_qsv', 'av1_qsv'], ['av1_amf', 'av1_amf'], ['x265', 'libx265'], ['svtav1', 'libsvtav1']]) out[k] = await test(e);
    out.hevc = out.hevc_nvenc ? 'hevc_nvenc' : out.hevc_qsv ? 'hevc_qsv' : out.hevc_amf ? 'hevc_amf' : out.x265 ? 'libx265' : '';
    out.av1 = out.av1_nvenc ? 'av1_nvenc' : out.av1_qsv ? 'av1_qsv' : out.av1_amf ? 'av1_amf' : out.svtav1 ? 'libsvtav1' : '';
    try { const v = require('child_process').execFileSync(ffmpegPath(), ['-hide_banner', '-muxers'], { windowsHide: true, timeout: 8000 }).toString(); out.whip = /\bwhip\b/.test(v); } catch (e) { out.whip = false; }
    try { const v = require('child_process').execFileSync(ffmpegPath(), ['-version'], { windowsHide: true, timeout: 8000 }).toString(); out.version = (/ffmpeg version (\S+)/.exec(v) || [])[1] || ''; } catch (e) {}
    return out;
  })();
  return encCache;
}

// ====================== NDI (proses terpisah) ======================
const ndi = {
  w: null, rid: 1, wait: new Map(),
  ensure() {
    if (this.w) return this.w;
    const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1', KLM_FFMPEG: ffmpegPath() });
    this.w = fork(path.join(__dirname, 'ndi-worker.js'), [], { env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    this.w.stderr && this.w.stderr.on('data', (d) => { ndi.log = ((ndi.log || '') + d).slice(-3000); });
    this.w.on('message', (m) => {
      if (m.t === 'res') { const f = this.wait.get(m.rid); if (f) { this.wait.delete(m.rid); f(m.r); } }
      else if (m.t === 'chunk') { const s = ins.get(m.id); if (s && !s.stopped) feed(s, Buffer.from(m.buf)); }
      else if (m.t === 'restart') { const s = ins.get(m.id); if (s) { s.buf = Buffer.alloc(0); s.init = null; } }
      else if (m.t === 'log') ndi.log = ((ndi.log || '') + '\n' + m.msg).slice(-3000);
    });
    this.w.on('exit', () => { this.w = null; for (const f of this.wait.values()) f({ ok: false, msg: 'Proses NDI berhenti' }); this.wait.clear(); });
    return this.w;
  },
  call(m) {
    return new Promise((res) => {
      const rid = this.rid++; this.wait.set(rid, res);
      try { this.ensure().send(Object.assign({ rid }, m)); } catch (e) { this.wait.delete(rid); res({ ok: false, msg: e.message }); }
      setTimeout(() => { if (this.wait.has(rid)) { this.wait.delete(rid); res({ ok: false, msg: 'NDI tidak merespons' }); } }, 15000);
    });
  },
  data(buf) { if (this.w) try { this.w.send({ cmd: 'send-data', buf }); } catch (e) {} }
};

// ====================== SRT → gateway / decoder TV ======================
// MediaRecorder (WebM) → ffmpeg → MPEG-TS SRT. Bila koneksi putus (gateway restart / jaringan), ffmpeg dijalankan ulang
// otomatis: header WebM disimpan lalu disambung lagi mulai Cluster berikutnya (≤ 1 GOP), tanpa menghentikan mixer.
const CLUSTER = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
// ---- KLM Native N1: aliran MPEG-PS dari mesin (pipa per output) → ffmpeg baru selalu menerima kepala (pack + PSM) lalu data
// mulai pack header sebelum frame kunci (SPS) berikutnya — sama seperti trik Cluster WebM di atas
function psFirstPes(b) { for (let i = 0; i + 3 < b.length; i++) if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && (b[i + 3] === 0xE0 || b[i + 3] === 0xC0 || b[i + 3] === 0xBD)) return i; return -1; }
function psCut(b) {
  let pack = -1;
  for (let i = 0; i + 3 < b.length; i++) {
    if (b[i] !== 0 || b[i + 1] !== 0 || b[i + 2] !== 1) continue;
    const c = b[i + 3]; if (c === 0xBA) pack = i; else if (!(c & 0x80) && (c & 0x1f) === 7 && pack >= 0) return pack;
  }
  return -1;
}
function psSync(write) {
  let hdr = null, synced = false, tail = null;
  return {
    feed(b, isHdr) {
      if (!b) return;
      if (!hdr && b.length > 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0xBA) { const i = psFirstPes(b); if (i > 0) hdr = Buffer.from(b.subarray(0, i)); }
      if (isHdr) return;
      if (synced) return write(b);
      const w = tail ? Buffer.concat([tail, b]) : b, st = psCut(w);
      if (st < 0) { tail = w.subarray(Math.max(0, w.length - 65536)); return; }
      synced = true; tail = null; if (hdr) write(hdr); write(w.subarray(st));
    },
    resync() { synced = false; tail = null; }
  };
}
function srtSession(cfg, tell, native) {
  const S = { header: null, pre: [], preLen: 0, proc: null, needSync: false, stopped: false, fails: 0, status: 'menyambung', t0: 0, log: '', live: false, bytes: 0 };
  const setStatus = (st, msg) => { if (S.status !== st || msg) { S.status = st; tell({ t: 'status', status: st, msg: msg || '' }); } };
  function reason() {
    const L = S.log;
    if (/Connection setup failure: connection timed out|timed out/i.test(L)) return 'Gateway tidak menjawab (cek IP/port/firewall)';
    if (/rejected|REJ_/i.test(L)) return 'Ditolak gateway (cek passphrase / stream ID)';
    if (/passphrase|BADSECRET|decrypt/i.test(L)) return 'Passphrase tidak cocok';
    if (/address already in use|bind/i.test(L)) return 'Port sudah dipakai aplikasi lain';
    if (/Connection refused|refused/i.test(L)) return 'Koneksi ditolak (gateway belum siap)';
    if (/Protocol not found|srt.*not/i.test(L)) return 'ffmpeg ini tidak mendukung SRT';
    return 'Koneksi terputus';
  }
  function run() {
    if (S.stopped) return;
    let p; try { p = spawn(ffmpegPath(), buildSrtArgs(cfg), { windowsHide: true }); } catch (e) { setStatus('error', e.message); return; }
    S.proc = p; S.t0 = Date.now(); S.live = false; S.log = ''; S.needSync = !!S.header; if (S.ps) S.ps.resync();
    if (S.fails) setStatus('ulang', S.lastMsg); else setStatus(cfg.mode === 'listener' ? 'menunggu' : 'menyambung');
    p.stdin.on('error', () => {});
    p.stderr.on('data', (d) => {
      const t = d.toString(); S.log = (S.log + t).slice(-4000);
      const x = /frame=\s*(\d+).*?fps=\s*([\d.]+).*?size=\s*(\S+).*?bitrate=\s*([\d.]+\w+\/s).*?speed=\s*([\d.]+x)/.exec(t);
      if (x) { if (!S.live) { S.live = true; S.fails = 0; setStatus('live'); } tell({ t: 'stats', frame: +x[1], fps: +x[2], size: x[3], bitrate: x[4], speed: x[5] }); }
      else tell({ t: 'log', msg: t.slice(0, 400) });
    });
    p.on('error', (e) => { S.log += '\n' + e.message; });
    p.on('close', () => {
      S.proc = null;
      if (S.stopped) return;
      S.fails++;
      const wait = Math.min(5000, 700 * S.fails);
      S.lastMsg = reason() + ' — menyambung ulang otomatis';
      setStatus('ulang', S.lastMsg);
      setTimeout(run, wait);
    });
  }
  function write(buf) { if (S.proc && S.proc.stdin.writable && S.proc.stdin.writableLength < 32e6) S.proc.stdin.write(buf); }
  if (native) S.ps = psSync(write);
  run();
  tell({ t: 'started', url: srtUrl(cfg) });
  return {
    S, tell: (fn) => { tell = fn; },
    data(buf, isHdr) {
      if (S.ps) { if (buf) { S.bytes += buf.length; S.ps.feed(buf, isHdr); } return; } // aliran mesin native
      S.bytes += buf.length;
      if (!S.header) { // kumpulkan header WebM (EBML + Segment + Tracks) sampai Cluster pertama
        S.pre.push(buf); S.preLen += buf.length;
        const all = Buffer.concat(S.pre); const i = all.indexOf(CLUSTER);
        if (i > 0) { S.header = all.subarray(0, i); S.pre = []; write(all); }
        else if (S.preLen > 4e6) { S.header = Buffer.alloc(0); write(all); S.pre = []; }
        return;
      }
      if (S.needSync) { // ffmpeg baru: kirim header lalu mulai dari Cluster berikutnya
        const i = buf.indexOf(CLUSTER); if (i < 0) return;
        S.needSync = false; write(S.header); write(buf.subarray(i)); return;
      }
      write(buf);
    },
    stop() {
      S.stopped = true;
      const p = S.proc; if (p) { try { p.stdin.end(); } catch (e) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 2500); }
    }
  };
}

// ====================== OUTPUT via WebSocket ======================
// Catatan streaming di disk (config/klm-stream.log): mulai, berhenti + sebabnya (kode & pesan terakhir ffmpeg), tampilan
// terputus / tersambung lagi — supaya siaran yang berhenti sendiri bisa ditelusuri sesudahnya (log di layar hilang saat dimuat ulang).
function slog(m) {
  try {
    const d = process.env.KLM_CONFIG_DIR; if (!d) return;
    const f = path.join(d, 'klm-stream.log');
    try { if (fs.statSync(f).size > 1048576) fs.renameSync(f, f + '.1'); } catch (e) {}
    fs.appendFileSync(f, new Date().toISOString() + ' ' + String(m).replace(/(rtmps?:\/\/[^\s|'"]*\/)[^\s|'"]+/g, '$1••••') + '\n');
  } catch (e) {}
}
const dur = (ms) => { const s = Math.round(ms / 1000); return (s >= 3600 ? Math.floor(s / 3600) + 'j ' : '') + Math.floor((s % 3600) / 60) + 'm ' + (s % 60) + 'd'; };
// Sesi streaming. Output native (mesin video native → MPEG-TS → ffmpeg) seluruhnya berjalan di proses utama + mesin, jadi
// TIDAK ikut berhenti bila tampilan KLM dimuat ulang / proses tampilan berhenti: sesi dilepas sementara dan menunggu
// tampilan menyambung lagi (maks. 120 dtk). Dulu koneksi tampilan putus = ffmpeg langsung dimatikan = live di
// YouTube/Facebook berhenti beberapa menit setelah mulai (saat tampilan dipulihkan otomatis).
const streams = new Map(); let sSeq = 0, nativeStop = null;
const DETACH_MS = +process.env.KLM_DETACH_MS || 600000; // siaran native tetap jalan maks. 10 menit menunggu tampilan kembali
// Tiap tujuan live (akun) = proses ffmpeg sendiri yang menyalin MPEG-TS dari satu sumber (sekali encode). Jadi akun bisa
// DITAMBAH / DIUBAH / DILEPAS saat live tanpa mengganggu tujuan lain, dan tujuan yang putus (server live memutus,
// internet sesaat hilang) disambung ulang sendiri — dulu satu ffmpeg (tee) untuk semua: putus = seluruh live berhenti.
const RETRY = [1, 2, 4, 8, 15, 30];
function tsSync(b) { // awal paket TS (0x47 tiap 188 byte) supaya tujuan baru mulai rapi di tengah aliran
  for (let i = 0; i < Math.min(b.length, 188 * 4); i++) if (b[i] === 0x47 && (i + 188 >= b.length || b[i + 188] === 0x47) && (i + 376 >= b.length || b[i + 376] === 0x47)) return i;
  return -1;
}
const hostOf = (u) => String(u || '').replace(/^(\w+:\/\/[^/?]+).*/, '$1');
function destState(sess, d, state, err, retry) {
  d.state = state; d.err = err || '';
  sess.tell({ t: 'dest', id: d.id, state, err: d.err, retry: retry || 0 });
}
function destSpawn(sess, d) {
  if (sess.stopping || d.removed || !sess.proc) return;
  d.retryT = null; d.synced = false; d.tail = ''; d.t0 = Date.now(); d.wr = 0; d.lastC = 0; d.liveAt = 0;
  let proc;
  try { proc = spawn(ffmpegPath(), buildSinkArgs(d.url), { windowsHide: true }); } catch (e) { destState(sess, d, 'error', e.message); return; }
  d.proc = proc;
  destState(sess, d, d.tries ? 'ulang' : 'menyambung');
  proc.stdin.on('error', () => {});
  proc.stderr.on('data', (x) => {
    const s = x.toString(); d.tail = (d.tail + s).slice(-3000);
    const t = /time=\s*(\d+):(\d+):([\d.]+)/.exec(s);
    if (t && d.state !== 'live' && (+t[1] * 3600 + +t[2] * 60 + +t[3]) >= 1) { d.liveAt = Date.now(); destState(sess, d, 'live'); slog('[' + sess.id + '] ' + d.id + ' LIVE → ' + hostOf(d.url)); }
    if (/failed|error|refused|denied|broken pipe|timed out|reset by peer|end of file|I\/O/i.test(s) && !/update header|Qavg|decode_slice_header|non-existing PPS|no frame!|Last message repeated/i.test(s) && Date.now() - (d.logAt || 0) > 3000) { d.logAt = Date.now(); sess.tell({ t: 'log', msg: '[' + d.id + '] ' + s.slice(0, 500) }); slog('[' + sess.id + '] ' + d.id + ' ffmpeg: ' + s.replace(/\s+/g, ' ').trim().slice(0, 300)); }
  });
  proc.on('close', (code) => {
    if (d.proc !== proc) return;
    d.proc = null;
    if (sess.stopping || d.removed) return;
    const ls = d.tail.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && !/^frame=|^size=|Stream #|Metadata|Duration|encoder\s*:|decode_slice_header|non-existing PPS|no frame!|Last message repeated/.test(l));
    const er = ls.filter((l) => /error|failed|refused|denied|reset|timed out|I\/O|broken|not found|forbidden|unauthori/i.test(l));
    const last = (er.length ? er.slice(-2) : ls.slice(-1)).join(' | ').replace(/^\[[^\]]+\]\s*/, '').slice(0, 300);
    if (d.liveAt && Date.now() - d.liveAt > 60000) d.tries = 0; // sempat live lama → mulai lagi dari jeda pendek
    const wait = RETRY[Math.min(d.tries, RETRY.length - 1)]; d.tries++;
    slog('[' + sess.id + '] ' + d.id + ' terputus (kode ' + code + ', ' + dur(Date.now() - d.t0) + ') → sambung ulang dalam ' + wait + ' dtk' + (last ? ' • ' + last : ''));
    destState(sess, d, 'ulang', last || ('terputus (kode ' + code + ')'), wait);
    d.retryT = setTimeout(() => destSpawn(sess, d), wait * 1000);
  });
  proc.on('error', (e) => destState(sess, d, 'error', e.message));
}
function destAdd(sess, id, url) {
  id = String(id || '').slice(0, 64); url = String(url || '').trim();
  if (!id || !url || sess.stopping) return;
  const old = sess.dests.get(id);
  if (old && old.url === url && (old.proc || old.retryT)) { destState(sess, old, old.state, old.err); return; }
  if (old) destDel(sess, id, 'diganti');
  const d = { id, url, proc: null, state: 'menyambung', err: '', tries: 0, retryT: null, wr: 0, drop: 0, lastC: 0, synced: false, removed: false };
  sess.dests.set(id, d);
  slog('[' + sess.id + '] ' + id + ' tujuan ditambah → ' + hostOf(url));
  destSpawn(sess, d);
}
function destDel(sess, id, why) {
  const d = sess.dests.get(id); if (!d) return;
  d.removed = true; clearTimeout(d.retryT); sess.dests.delete(id);
  const p = d.proc; d.proc = null;
  if (p) { try { p.stdin.end(); } catch (e) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 3000); }
  slog('[' + sess.id + '] ' + id + ' tujuan dilepas (' + (why || 'dari KLM') + ')');
  sess.tell({ t: 'dest', id, state: 'off' });
}
function stopSess(sess, why) {
  if (sess.stopping) return; sess.stopping = true;
  clearTimeout(sess.detT); sess.detT = null;
  slog('[' + sess.id + '] dihentikan: ' + why + ' (berjalan ' + dur(Date.now() - sess.t0) + ')');
  for (const d of sess.dests.values()) clearTimeout(d.retryT);
  // siaran dilanjutkan otomatis ke tujuan yang sama: sambungan lama ke server live segera ditutup, supaya sambungan baru tidak
  // ditolak (YouTube/Facebook hanya menerima satu sambungan per stream key)
  if (/^dilanjutkan otomatis/.test(String(why || ''))) for (const d of sess.dests.values()) { d.removed = true; const p = d.proc; if (p) { try { p.stdin.end(); } catch (e) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 300); } }
  const p = sess.proc; if (p) { try { p.stdin.end(); } catch (e) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 4000); }
  if (sess.native && sess.out && nativeStop && sess.detached && !sess.nStop) { sess.nStop = true; try { nativeStop(sess.out); } catch (e) {} } // tidak ada tampilan yang menghentikan output mesin
}
// pasang penangan ffmpeg sumber sesi (dipakai juga saat sumber dijalankan ulang — Tahap 3)
function hookSource(sess, proc) {
  const net = sess.net;
  proc.stdin.on('error', () => {});
  proc.stdout.on('data', (b) => { // satu aliran MPEG-TS → semua tujuan
    for (const d of sess.dests.values()) {
      const p = d.proc; if (!p || !p.stdin.writable) continue;
      let x = b;
      if (!d.synced) { const i = tsSync(b); if (i < 0) continue; if (i) x = b.subarray(i); d.synced = true; }
      if (p.stdin.writableLength < 16e6) { d.wr += x.length; p.stdin.write(x); } else d.drop += x.length;
    }
  });
  proc.stderr.on('data', (d) => {
    const s = d.toString();
    sess.tail = (sess.tail + s).slice(-4000);
    // mode copy: size & bitrate bisa N/A → bitrate dihitung dari bitrate encoder
    const x = /(?:frame=\s*(\d+).*?fps=\s*([\d.]+).*?)?time=\s*(\S+)\s+bitrate=\s*([\d.]+\w+\/s|N\/A).*?speed=\s*([\d.]+x|N\/A)/.exec(s.split('\r').filter(Boolean).pop() || s);
    if (x) sess.tell({ t: 'stats', frame: +x[1] || 0, fps: +x[2] || +sess.cfg.fps || 0, time: x[3], bitrate: x[4] === 'N/A' ? ((sess.cfg.videoBitrate || 0) + (sess.cfg.audioBitrate || 0)) + 'kbits/s' : x[4], speed: x[5] === 'N/A' ? '' : x[5] });
    if (!x || /failed|error|refused|denied/i.test(s)) sess.tell({ t: 'log', msg: s.slice(0, 600) });
    if (/failed|error|refused|denied|broken pipe|timed out|end of file|I\/O/i.test(s) && !/update header|Qavg/i.test(s) && Date.now() - sess.logAt > 3000) { sess.logAt = Date.now(); slog('[' + sess.id + '] sumber: ' + s.replace(/\s+/g, ' ').trim().slice(0, 400)); }
  });
  proc.on('close', (code) => {
    if (sess.proc !== proc) return; // sumber diganti (mesin native dijalankan ulang) — sesi tetap
    const last = sess.tail.split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && !/^frame=|^size=/.test(l)).slice(-3).join(' | ');
    slog('[' + sess.id + '] sumber berhenti, kode ' + code + ' setelah ' + dur(Date.now() - sess.t0) + (sess.stopping ? '' : ' (TIDAK diminta)') + (last ? ' • ' + last.slice(0, 500) : ''));
    sess.proc = null; if (sess.untap) { sess.untap(); sess.untap = null; } if (sess.netT) { clearInterval(sess.netT); sess.netT = null; }
    const was = sess.stopping; sess.stopping = true;
    for (const d of sess.dests.values()) { d.removed = true; clearTimeout(d.retryT); const p = d.proc; if (p) { try { p.stdin.end(); } catch (e) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 4000); } }
    if (!was) sess.tell({ t: 'ended', code });
    clearTimeout(sess.detT); streams.delete(sess.id);
    if (sess.detached && sess.native && sess.out && nativeStop && !sess.nStop) { sess.nStop = true; try { nativeStop(sess.out); } catch (e) {} }
  });
  proc.on('error', (e) => { slog('[' + sess.id + '] ffmpeg galat: ' + e.message); sess.tell({ t: 'error', msg: 'ffmpeg: ' + e.message }); });
}
function startStream(m, ws, tell0) {
  const sess = { id: 's' + Date.now().toString(36) + (++sSeq), ws, native: !!m.native, out: '', cfg: m.cfg || {}, t0: Date.now(), proc: null, untap: null, netT: null, detT: null, detached: 0, stopping: false, tail: '', logAt: 0, dests: new Map() };
  sess.tell = (o) => { const w = sess.ws; if (w && w.readyState === 1) { try { w.send(JSON.stringify(o)); } catch (e) {} } };
  // tahap 1 — sumber: WebM (MediaRecorder) / MPEG dari mesin native → MPEG-TS sekali encode / salin
  const args = buildSourceArgs(sess.cfg);
  let proc;
  try { proc = spawn(ffmpegPath(), args, { windowsHide: true }); } catch (e) { tell0({ t: 'error', msg: e.message }); return null; }
  sess.proc = proc; streams.set(sess.id, sess);
  const list = (sess.cfg.destinations || []).filter((d) => d.enabled !== false && d.url);
  slog('[' + sess.id + '] mulai ' + (sess.native ? 'native' : 'biasa (' + (sess.cfg.encoder || '?') + ')') + ' • video ' + (sess.cfg.videoBitrate || '?') + ' kbps • audio ' + (sess.cfg.audioBitrate || '?') + ' kbps • ' + (sess.cfg.fps || '?') + ' fps • ' + list.length + ' tujuan: ' + list.map((d) => hostOf(d.url)).join(', '));
  // telemetri jaringan (tiap detik): antrean data yang belum diterima ffmpeg tujuan (tertahan = upload internet lebih lambat
  // dari bitrate), data yang terpaksa dibuang, dan laju yang benar-benar terkirim (tujuan paling lambat) → bitrate dinamis
  const net = sess.net = { wr: 0, drop: 0, lastC: 0, lastT: Date.now(), dropLog: 0 };
  sess.feed = (b) => { const p = sess.proc; if (p && p.stdin.writable && p.stdin.writableLength < 32e6) { net.wr += b.length; p.stdin.write(b); } else net.drop += b.length; };
  hookSource(sess, proc);
  // output native (mesin video native): MPEG dari klm-engine langsung ke ffmpeg, bukan dari WebSocket
  if (sess.native && nativeTap) sess.untap = nativeTap(sess.feed);
  sess.netT = setInterval(() => {
    const p = sess.proc; if (!p) return;
    const now = Date.now(), dt = Math.max(0.2, (now - net.lastT) / 1000);
    let q = p.stdin.writableLength, drop = net.drop, kbps = -1;
    for (const d of sess.dests.values()) {
      const dq = d.proc ? d.proc.stdin.writableLength : 0, c = d.wr - dq;
      if (d.proc && d.state === 'live') { const k = Math.round((c - d.lastC) * 8 / 1000 / dt); kbps = kbps < 0 ? k : Math.min(kbps, k); q = Math.max(q, dq); }
      d.lastC = c; drop += d.drop;
    }
    sess.tell({ t: 'net', q, drop, kbps: Math.max(0, kbps) });
    if (drop > net.dropLog && now - (net.dropAt || 0) > 30000) { net.dropAt = now; slog('[' + sess.id + '] upload internet tidak mengejar bitrate — ' + Math.round((drop - net.dropLog) / 1024) + ' KB data dibuang (antrean ' + Math.round(q / 1048576) + ' MB)'); net.dropLog = drop; }
    net.lastT = now;
  }, 1000);
  sess.tell({ t: 'started', sid: sess.id, args: args.join(' ') });
  list.forEach((d, i) => destAdd(sess, d.id || ('d' + (i + 1)), d.url)); // tahap 2 — satu ffmpeg (salin) per tujuan
  return sess;
}
const wssOut = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
wssOut.on('connection', (ws) => {
  let kind = null, srt = null, sess = null, nat = null; // nat = output pipa mesin (SRT / NDI native)
  const tell = (o) => { try { ws.send(JSON.stringify(o)); } catch (e) {} };
  ws.on('message', async (data, isBinary) => {
    if (!isBinary) {
      let m; try { m = JSON.parse(data.toString()); } catch (e) { return; }
      // perintah sesi streaming (tidak mengganti jenis koneksi)
      if (m.kind === 'bind') { if (sess && /^[\w]{1,64}$/.test(String(m.out || ''))) sess.out = String(m.out); return; }
      if (m.kind === 'stop') { if (sess) { const x = sess; sess = null; x.ws = null; stopSess(x, m.why || 'dihentikan dari KLM'); } if (nat) { natStop(nat, 'dihentikan dari KLM'); nat = null; } return; }
      if (m.kind === 'attach-pipe') { // tampilan dimuat ulang → ambil alih lagi SRT / NDI native yang masih berjalan
        const x = natOuts.get(String(m.out || '')); if (!x) return tell({ t: 'error', msg: 'output tidak ditemukan' });
        clearTimeout(x.detT); x.detT = null; x.ws = ws; x.tell = tell; nat = x; kind = x.kind; if (x.srt) x.srt.tell(tell);
        return tell({ t: 'started', attached: true, kind: x.kind, out: x.out, t0: x.t0, cfg: x.cfg });
      }
      // akun ditambah / diubah / dilepas saat live → hanya tujuan itu yang disambung / diputus
      if (m.kind === 'dest-add') { if (sess && sess.proc) destAdd(sess, m.id, m.url); return; }
      if (m.kind === 'dest-del') { if (sess) destDel(sess, String(m.id || ''), m.why); return; }
      if (m.kind === 'attach') { // tampilan dimuat ulang → ambil alih lagi siaran native yang masih berjalan
        const x = [...streams.values()].filter((y) => y.detached && y.proc && !y.stopping).sort((a, b) => b.t0 - a.t0)[0];
        if (!x) return tell({ t: 'error', msg: 'tidak ada siaran yang berjalan' });
        clearTimeout(x.detT); x.detT = null; x.detached = 0; x.ws = ws; sess = x; kind = 'stream';
        slog('[' + x.id + '] tampilan tersambung lagi — siaran tetap berjalan (' + dur(Date.now() - x.t0) + ')');
        return tell({ t: 'started', attached: true, sid: x.id, out: x.out, t0: x.t0, native: x.native, vk: +x.cfg.videoBitrate || 0, ak: +x.cfg.audioBitrate || 0, nDest: x.dests.size, dests: [...x.dests.values()].map((d) => ({ id: d.id, url: d.url, state: d.state, err: d.err })) });
      }
      kind = m.kind;
      if (kind === 'stream') {
        sess = startStream(m, ws, tell);
      } else if (m.native && (kind === 'srt' || kind === 'ndi')) { // KLM Native N1: SRT / NDI dari aliran mesin (pipa)
        nat = await natStart(kind, m, ws, tell);
      } else if (kind === 'srt') {
        srt = srtSession(m.cfg || {}, tell);
      } else if (kind === 'ndi') {
        const r = await ndi.call({ cmd: 'send', opts: m.opts });
        tell(r.ok ? { t: 'started' } : { t: 'error', msg: r.msg });
      }
      return;
    }
    if (kind === 'stream' && sess && sess.proc && sess.proc.stdin.writable) { sess.net.wr += data.length; sess.proc.stdin.write(data); }
    else if (kind === 'srt' && srt) srt.data(data);
    else if (kind === 'ndi') ndi.data(data);
  });
  ws.on('close', () => {
    if (nat && nat.ws === ws) { // tampilan dimuat ulang / crash → SRT / NDI native tetap jalan, menunggu diambil alih
      const x = nat; nat = null; x.ws = null; x.tell = () => {}; if (x.srt) x.srt.tell(() => {});
      slog('[' + x.out + '] ' + x.kind.toUpperCase() + ' native: tampilan terputus — tetap berjalan (maks. ' + DETACH_MS / 1000 + ' dtk)');
      x.detT = setTimeout(() => natStop(x, 'tampilan tidak tersambung lagi'), DETACH_MS);
    }
    if (sess && sess.ws === ws) {
      const x = sess; sess = null; x.ws = null;
      if (x.proc && x.native && !x.stopping) { // tampilan dimuat ulang / berhenti → siaran native tetap jalan, tunggu disambung lagi
        x.detached = Date.now();
        slog('[' + x.id + '] tampilan terputus — siaran native tetap berjalan, menunggu tampilan tersambung lagi (maks. ' + DETACH_MS / 1000 + ' dtk)');
        x.detT = setTimeout(() => stopSess(x, 'tampilan tidak tersambung lagi dalam ' + DETACH_MS / 1000 + ' dtk'), DETACH_MS);
      } else if (x.proc) stopSess(x, 'koneksi tampilan ditutup');
    }
    if (kind === 'ndi') ndi.call({ cmd: 'send-stop' });
    if (srt) srt.stop();
  });
});
// ---- KLM Native N1: sesi SRT / NDI dari aliran mesin ----
const natOuts = new Map(); // id output mesin → { kind, out, ws, tell, srt, untap, t0, cfg, detT }
let nativePipe = null;
async function natStart(kind, m, ws, tell) {
  const out = String(m.out || ''); if (!/^\w{1,64}$/.test(out)) { tell({ t: 'error', msg: 'id output tidak sah' }); return null; }
  const x = { kind, out, ws, tell, srt: null, untap: null, t0: Date.now(), cfg: m.cfg || m.opts || {}, detT: null, sync: null };
  if (kind === 'srt') x.srt = srtSession(Object.assign({}, m.cfg || {}, { encoder: 'copy', inFmt: 'mpeg' }), (o) => x.tell(o), true);
  else {
    const r = await ndi.call({ cmd: 'send', opts: Object.assign({}, m.opts || {}, { inFmt: 'mpeg' }) });
    if (!r.ok) { tell({ t: 'error', msg: r.msg }); return null; }
    x.sync = psSync((b) => ndi.data(b));
    tell({ t: 'started' });
  }
  let tries = 0;
  const tap = () => {
    x.untap = nativePipe ? nativePipe(out, (b, isHdr) => { if (b === null) return natStop(x, 'output mesin berhenti'); if (x.srt) x.srt.data(b, isHdr); else x.sync.feed(b, isHdr); }) : null;
    if (!x.untap && natOuts.has(out) && ++tries < 40) setTimeout(tap, 100); // pipa baru saja dibuat mesin
  };
  natOuts.set(out, x); tap();
  slog('[' + out + '] ' + kind.toUpperCase() + ' native mulai');
  return x;
}
function natStop(x, why) {
  if (!x || !natOuts.has(x.out)) return;
  natOuts.delete(x.out); clearTimeout(x.detT);
  try { x.untap && x.untap(); } catch (e) {}
  if (x.srt) x.srt.stop(); else ndi.call({ cmd: 'send-stop' });
  if (nativeStop) try { nativeStop(x.out); } catch (e) {}
  slog('[' + x.out + '] ' + x.kind.toUpperCase() + ' native berhenti: ' + why);
  try { x.tell({ t: 'closed-native', why }); } catch (e) {}
}
/** Tahap 3: mesin native dijalankan ulang tanpa tampilan → ffmpeg sumber tiap siaran native dimulai baru (aliran MPEG-TS baru
 *  dari mesin), sambungan ke tujuan live disambung ulang. Sesi (tujuan, statistik) tetap sama. */
function restartNative(why) {
  let n = 0;
  for (const sess of streams.values()) {
    if (!sess.native || sess.stopping || !sess.proc) continue;
    const old = sess.proc; let proc;
    try { proc = spawn(ffmpegPath(), buildSourceArgs(sess.cfg), { windowsHide: true }); } catch (e) { slog('[' + sess.id + '] sumber gagal dijalankan ulang: ' + e.message); continue; }
    sess.proc = proc; hookSource(sess, proc); n++;
    try { old.stdin.end(); } catch (e) {} setTimeout(() => { try { old.kill('SIGKILL'); } catch (e) {} }, 3000);
    for (const d of sess.dests.values()) { d.synced = false; const p = d.proc; if (p) { d.tries = 0; try { p.stdin.end(); } catch (e) {} setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} }, 1500); } } // tujuan menyambung ulang (jeda 1 dtk)
    slog('[' + sess.id + '] sumber dimulai ulang: ' + (why || 'mesin native dijalankan ulang'));
  }
  return n;
}
/** jumlah output yang sedang berjalan (streaming / SRT) — proses utama tidak memuat ulang tampilan saat siaran */
function activeOutputs() { return [...streams.values()].filter((x) => x.proc && !x.stopping).length + natOuts.size; }

// ====================== HTTP /hub/* ======================
function readJson(req) {
  return new Promise((res) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch (e) { res({}); } }); });
}
function json(res, o, code) { res.writeHead(code || 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); }

async function handle(req, res, p) {
  if (p.startsWith('/hub/in/data/')) {
    const s = ins.get(p.slice(13));
    if (!s || !s.init) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Codec': s.codec });
    res.write(s.init);
    s.subs.add(res);
    req.on('close', () => s.subs.delete(res));
    return;
  }
  if (p === '/hub/in/status') {
    const out = {};
    for (const [id, s] of ins) out[id] = { status: s.status, codec: s.codec, gen: s.gen, log: s.log.slice(-500) };
    return json(res, out);
  }
  if (p === '/hub/in/start') return json(res, inStart(await readJson(req)));
  if (p === '/hub/in/stop') return json(res, inStop((await readJson(req)).id));
  if (p === '/hub/encoders') return json(res, await detectEncoders());
  if (p === '/hub/ptz') return json(res, await ptz.command(await readJson(req)));
  if (p === '/hub/ndi/sources') return json(res, await ndi.call({ cmd: 'sources' }));
  if (p === '/hub/ndi/check') return json(res, await ndi.call({ cmd: 'check' }));
  res.writeHead(404); res.end();
}

function shutdown() {
  for (const id of [...ins.keys()]) inStop(id);
  for (const x of [...streams.values()]) { x.detached = 0; stopSess(x, 'aplikasi ditutup'); }
  if (ndi.w) try { ndi.w.kill(); } catch (e) {}
}

let nativeTap = null;
module.exports = { restartNative, handle, wssOut, ffmpegPath, setConfig: (fn) => { cfgFn = fn; }, shutdown, setNativeTap: (fn) => { nativeTap = fn; }, setNativeStop: (fn) => { nativeStop = fn; }, setNativePipe: (fn) => { nativePipe = fn; }, activeOutputs, slog, natOuts: () => [...natOuts.values()].map((x) => ({ kind: x.kind, out: x.out, t0: x.t0 })) };
