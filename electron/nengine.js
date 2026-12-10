/* KLM — jembatan mesin video native (klm-engine.exe, Direct3D 11), Fase 1 (eksperimen).
 * Monitor Preview / Program dirender native di jendela anak yang ditempel di atas jendela utama KLM.
 * Renderer mengirim perintah teks (lihat native/engine/klm-engine.cpp), kejadian dari mesin diteruskan ke renderer. */
'use strict';
const { app, ipcMain, screen, desktopCapturer, net } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

// model Latar AI (ikut terpasang di web/): mesin native membacanya langsung — dari dalam app.asar disalin dulu ke folder sementara
function segModelPath() {
  try {
    const src = path.join(__dirname, '..', 'web', 'selfie_segmenter.tflite');
    if (!fs.existsSync(src)) return '';
    if (!/\.asar[\\/]/i.test(src)) return src;
    const size = fs.statSync(src).size, dst = path.join(app.getPath('temp'), 'klm-seg-' + size + '.tflite');
    if (!fs.existsSync(dst) || fs.statSync(dst).size !== size) fs.writeFileSync(dst, fs.readFileSync(src));
    return dst;
  } catch (e) { return ''; }
}
function findExe() {
  if (process.platform !== 'win32') return '';
  const c = [];
  if (app.isPackaged) c.push(path.join(process.resourcesPath, 'engine', 'klm-engine.exe'));
  const nat = path.join(__dirname, '..', 'native', 'engine', 'build');
  c.push(path.join(nat, 'Release', 'klm-engine.exe'), path.join(nat, 'klm-engine.exe'));
  return c.find((p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }) || '';
}
// hanya perintah yang dikenal mesin, tanpa baris baru / karakter kendali (perintah utex/utk/ublob hanya dari proses utama)
const OK = /^(parent|out|rect|src|del|pvw|pgm|trans|tbar|stats|quit|ulay|probe|cam|camtest|camoff|camexp|camlist|kdecoff|ostart|ostop|obr|vt|naud|camaud|avoff|comp|ovl|ftb|ipos|fx|seg|bsize|szoom|card|cardoff|amix|aset|abus|aout|ain|adel|amm|aloudreset|afx|airload|amm2|vstnew|vstdel|vsted|vstbyp|vstpar|vstget|vstplist|vstld|vstldend|mon|monlist|tele|rbuf|rring|ndi)( [\w.,=@\- ]{0,4000})?$/;

// DuplicateHandle (kernel32) lewat koffi: handle NT tekstur lapisan UTC → disalin ke proses klm-engine
let K = null;
function k32() {
  if (K !== null) return K;
  K = false;
  if (process.platform !== 'win32') return K;
  try {
    const koffi = require('koffi'), lib = koffi.load('kernel32.dll');
    K = {
      OpenProcess: lib.func('uintptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)'),
      GetCurrentProcess: lib.func('uintptr_t __stdcall GetCurrentProcess()'),
      DuplicateHandle: lib.func('int __stdcall DuplicateHandle(uintptr_t sp, uintptr_t sh, uintptr_t tp, _Out_ uintptr_t *th, uint32_t access, int inherit, uint32_t opt)'),
      CloseHandle: lib.func('int __stdcall CloseHandle(uintptr_t h)')
    };
  } catch (e) { K = false; }
  return K;
}
const ntHandleOf = (ti) => { const b = (ti && ti.handle && ti.handle.ntHandle) || (ti && ti.sharedTextureHandle); return b && b.length >= 8 ? b.readBigUInt64LE(0) : b && b.length >= 4 ? BigInt(b.readUInt32LE(0)) : 0n; };

let mmSink = null; // mix-minus tamu Call dari mesin → proses kamera (camhost.js)
function setup({ win, log = () => {}, uiAlive = () => true, uiEpoch = () => 0, onResumed = () => {} }) {
  const tsTaps = new Set(); // penerima aliran MPEG (hub streaming)
  // output mesin yang sedang berjalan (rekam / streaming) — tetap berjalan walau tampilan dimuat ulang; tampilan yang baru
  // dimuat mengambil alih lagi (nengine:outs) dan proses utama tidak memuat ulang tampilan selama ada output
  const outsM = new Map();
  const unhex = (h) => { try { return h && h !== '-' ? Buffer.from(h, 'hex').toString('utf8') : ''; } catch (e) { return ''; } };
  function outTrack(l) {
    const a = l.split(' ');
    if (a[0] === 'ostart' && a[1]) outsM.set(a[1], { line: l, id: a[1], kind: String(a[2]).replace(/-hevc$/, ''), w: +a[3], h: +a[4], fps: +a[5], vk: +a[6], ak: +a[7], cbr: a[8] === '1', path: unhex(a[9]), src: a[10] || '', t0: Date.now(), ok: false });
    else if (a[0] === 'ostop' && outsM.has(a[1])) outsM.get(a[1]).stopping = true;
  }
  function outEv(s) {
    const a = s.split(' '), o = outsM.get(a[1]); if (!o) return;
    if (a[0] === 'ostarted') { o.ok = true; o.enc = a[2] === '-' ? '' : unhex(a[2]); o.hw = a[3] === '1'; o.cpu = a[4] === '1'; }
    else if (a[0] === 'ostopped') { outsM.delete(a[1]); if (o.ok && !o.stopping) queueResume([o]); } // berhenti tanpa diminta → mungkin dilanjutkan (Tahap 3)
    else if (a[0] === 'oerr' && !o.ok) outsM.delete(a[1]); // gagal dimulai
    else if (a[0] === 'obr' && +a[2] && a[3] === '1') o.vk = +a[2];
  }
  let tsBytes = 0;
  // ---- KLM Native N1: output lewat pipa bernama (SRT / NDI / kamera virtual) — tiap output aliran MPEG sendiri ----
  // Kepala aliran (pack + PSM) disimpan; penerima baru (sesi SRT/NDI di hub, termasuk setelah tampilan dimuat ulang)
  // menerima kepala dulu lalu data langsung. Sambungan pipa putus → disambung lagi selama output masih ada.
  const pipes = new Map(); // id output → { name, sock, hdr, taps:Set, bytes, alive }
  function pipeOpen(id, name) {
    if (!/^\w{1,64}$/.test(id) || !/^\\\\\.\\pipe\\klm-engine-[\w-]+$/.test(name)) return;
    const p = { name, sock: null, hdr: [], hdrLen: 0, taps: new Set(), bytes: 0, alive: true, tries: 0 };
    pipes.set(id, p);
    const connect = () => {
      if (!p.alive) return;
      const s = require('net').connect(name); p.sock = s;
      s.on('connect', () => { p.tries = 0; log('[nengine] pipa ' + id + ' tersambung'); });
      s.on('data', (b) => {
        p.bytes += b.length;
        if (p.hdrLen < 8192) { p.hdr.push(b.subarray(0, 8192 - p.hdrLen)); p.hdrLen += Math.min(b.length, 8192 - p.hdrLen); }
        for (const f of p.taps) { try { f(b); } catch (e) {} }
      });
      s.on('error', () => {});
      s.on('close', () => { p.sock = null; if (p.alive && ++p.tries < 50) setTimeout(connect, 200); });
    };
    setTimeout(connect, 30);
  }
  function pipeEnd(id) { const p = pipes.get(id); if (!p) return; p.alive = false; pipes.delete(id); try { p.sock && p.sock.destroy(); } catch (e) {} for (const f of p.taps) { try { f(null); } catch (e) {} } }
  // ---- Fase 3: kamera native → tekstur bersama → mixer (VideoFrame, tanpa salinan CPU) ----
  const sharedTexture = require('electron').sharedTexture;
  const camBuf = new Map(); // "id/gen/slot" → { h (handle di proses ini), buf, w, h }
  function camDropAll() { const k = k32(); for (const b of camBuf.values()) { if (k) try { k.CloseHandle(b.handle); } catch (e) {} } camBuf.clear(); }
  function onCbuf(a) { // cbuf id gen slot handle w h
    const k = k32(); const key = a[1] + '/' + a[2] + '/' + a[3];
    // cincin lama (generasi sebelumnya) kamera ini dilepas
    for (const [kk, b] of camBuf) if (kk.startsWith(a[1] + '/') && !kk.startsWith(a[1] + '/' + a[2] + '/')) { if (k) try { k.CloseHandle(b.handle); } catch (e) {} camBuf.delete(kk); }
    if (!k || !hProc) return;
    const out = [0];
    if (!k.DuplicateHandle(hProc, BigInt(a[4]), k.GetCurrentProcess(), out, 0, 0, 2) || !out[0]) { toWin('camerr ' + a[1] + ' DuplicateHandle gagal'); return; }
    const buf = Buffer.alloc(8); buf.writeBigUInt64LE(BigInt(out[0]));
    camBuf.set(key, { handle: out[0], buf, w: +a[5], h: +a[6] });
  }
  function onCfr(a) { // cfr id gen slot seq
    const key = a[1] + '/' + a[2] + '/' + a[3], b = camBuf.get(key);
    const rel = () => write('crel ' + a[1] + ' ' + a[2] + ' ' + a[3]);
    const w = win(); let fr = null; try { fr = w && !w.isDestroyed() ? w.webContents.mainFrame : null; } catch (e) {}
    if (!b || !fr || !sharedTexture || !sharedTexture.importSharedTexture) { rel(); return; }
    let imp;
    try {
      imp = sharedTexture.importSharedTexture({
        textureInfo: { pixelFormat: 'bgra', codedSize: { width: b.w, height: b.h }, visibleRect: { x: 0, y: 0, width: b.w, height: b.h }, timestamp: 0, handle: { ntHandle: b.buf } },
        allReferencesReleased: rel // mixer selesai memakai frame ini → slot cincin boleh dipakai lagi
      });
    } catch (e) { rel(); camFail = camFail || ('impor tekstur: ' + e.message); toWin('camerr ' + a[1] + ' ' + camFail); return; }
    sharedTexture.sendSharedTexture({ frame: fr, importedSharedTexture: imp }, 'cam:' + a[1], { W: b.w, H: b.h, seq: +a[4] })
      .catch((e) => { if (!camFail) { camFail = 'kirim tekstur: ' + (e && e.message); toWin('camerr ' + a[1] + ' ' + camFail); } })
      .finally(() => { try { imp.release(); } catch (e) {} });
  }
  let camFail = '';
  let P = null, buf = '', st = { state: 'off' }, restarts = 0, want = false;
  // ---- Fase 2: grafis UTC ----
  let hProc = 0, utcOn = false, utcErr = '', onUtcWant = null;
  const ul = new Map();       // lapisan → { fly: {seq, h, t}, pend: {h, meta}, seq }
  const tkCache = new Map();  // lapisan → { strip, geo } (dikirim ulang saat mesin / UTC native dinyalakan)
  const lay = (id) => { let x = ul.get(id); if (!x) { x = { fly: null, pend: null, seq: 0 }; ul.set(id, x); } return x; };
  function dropUtc() { for (const x of ul.values()) { if (x.fly) { x.fly.unref(x.fly.h); x.fly = null; } if (x.pend) { x.pend.unref(x.pend.h); x.pend = null; } } }
  function sendTex(id, x, h, meta, unref, cmdName) {
    const k = k32(), src = ntHandleOf(h.tex && h.tex.textureInfo);
    if (!k || !hProc || !src || !P) { unref(h); return; }
    const out = [0];
    if (!k.DuplicateHandle(k.GetCurrentProcess(), src, hProc, out, 0, 0, 2 /* DUPLICATE_SAME_ACCESS */) || !out[0]) {
      unref(h); if (!utcErr) { utcErr = 'DuplicateHandle gagal'; toWin('uerr - DuplicateHandle gagal'); } return;
    }
    const seq = ++x.seq;
    x.fly = { seq, h, unref, t: Date.now() }; x.cmd = cmdName || 'utex';
    write(x.cmd + ' ' + id + ' ' + String(out[0]) + ' ' + (meta.W | 0) + ' ' + (meta.H | 0) + ' ' + seq);
  }
  // dipanggil utc-osr.js untuk tiap gambar lapisan GPU; h = penampung tekstur ber-refcount, unref(h) wajib dipanggil
  function utcPush(id, h, meta, unref) {
    if (!utcOn || !P || st.state !== 'ready') { unref(h); return; }
    const x = lay(id);
    if (x.fly && Date.now() - x.fly.t > 1000) { x.fly.unref(x.fly.h); x.fly = null; } // mesin tidak membalas → jangan macet
    if (x.fly) { if (x.pend) x.pend.unref(x.pend.h); x.pend = { h, meta, unref }; return; }
    sendTex(id, x, h, meta, unref);
  }
  function onAck(id, seq) {
    const x = ul.get(id); if (!x || !x.fly || x.fly.seq !== seq) return;
    x.fly.unref(x.fly.h); x.fly = null;
    const p = x.pend; x.pend = null;
    if (p) { if ((utcOn || x.cmd === 'stex' || x.cmd === 'ptex') && P) sendTex(id, x, p.h, p.meta, p.unref, x.cmd); else p.unref(p.h); }
  }
  // sumber tekstur GPU lain (Web Browser offscreen) → mesin native sebagai sumber biasa
  function extPush(id, h, meta, unref, cmdName) { // cmdName: 'stex' (buram, Web Browser) | 'ptex' (alpha premultiplied, video stinger)
    if (!P || st.state !== 'ready') { unref(h); return; }
    const x = lay(id);
    if (x.fly && Date.now() - x.fly.t > 1000) { x.fly.unref(x.fly.h); x.fly = null; }
    if (x.fly) { if (x.pend) x.pend.unref(x.pend.h); x.pend = { h, meta, unref }; return; }
    sendTex(id, x, h, meta, unref, cmdName === 'ptex' ? 'ptex' : 'stex');
  }
  // running text native: pesan dari halaman overlay ({k:'strip'|'geo'|'live'|'reset'})
  const num = (v) => (Number.isFinite(+v) ? +(+v).toFixed(3) : 0);
  function tkSend(id, m) {
    if (!P || st.state !== 'ready' || !utcOn) return;
    if (m.k === 'reset') write('ureset ' + id);
    else if (m.k === 'live') write('utklive ' + id + ' ' + (m.id ? String(m.id).replace(/\W/g, '') || '-' : '-'));
    else if (m.k === 'geo' && m.vp) write('utkgeo ' + id + ' ' + String(m.id).replace(/\W/g, '') + ' ' + [m.vp.x, m.vp.y, m.vp.w, m.vp.h].map(num).join(' '));
    else if (m.k === 'strip' && m.vp && Array.isArray(m.tiles) && m.tiles.length) {
      const sid = String(m.id).replace(/\W/g, '') || 't';
      write('utk ' + id + ' ' + sid + ' ' + [m.at, m.vp.x, m.vp.y, m.vp.w, m.vp.h, m.w, m.speed, m.snap ? 1 : 0, m.px0, m.E0].map(num).join(' ') + ' ' + m.tiles.length);
      for (const t of m.tiles) {
        const b = Buffer.from(t.buf.buffer ? t.buf.buffer : t.buf, t.buf.byteOffset || 0, t.buf.byteLength || t.buf.length);
        const n = (t.w | 0) * (t.h | 0) * 4;
        if (b.length < n) continue;
        if (P && P.stdin.writable) { P.stdin.write('ublob ' + id + ' ' + sid + ' ' + num(t.x) + ' ' + (t.w | 0) + ' ' + (t.h | 0) + ' ' + n + '\n'); P.stdin.write(b.subarray(0, n)); }
      }
    }
  }
  function utcTk(id, m) {
    if (!m || typeof m !== 'object') return;
    let c = tkCache.get(id); if (!c) { c = {}; tkCache.set(id, c); }
    if (m.k === 'strip') { c.strip = m; c.geo = null; }
    else if (m.k === 'geo') { if (c.strip && c.strip.id === m.id) c.geo = m; }
    else if (m.k === 'live' || m.k === 'reset') { if (!m.id || !c.strip || c.strip.id === m.id || m.k === 'reset') { c.strip = null; c.geo = null; } }
    tkSend(id, m);
  }
  function resendTk() { for (const [id, c] of tkCache) { if (c.strip) tkSend(id, c.strip); if (c.geo) tkSend(id, c.geo); } }
  function setUtc(on) {
    on = !!on && !!k32();
    if (on === utcOn) return;
    utcOn = on; utcErr = '';
    if (!on) { dropUtc(); write('uclear'); write('ulay -'); }
    else { resendTk(); if (onUtcWant) onUtcWant(); } // utc-osr meminta gambar baru semua lapisan (grafis diam tidak menggambar ulang sendiri)
  }
  const toWin = (m) => { const w = win(); if (w && !w.isDestroyed()) w.webContents.send('nengine:ev', m); };
  const write = (l) => { if (P && P.stdin.writable) { try { P.stdin.write(l + '\n'); } catch (e) {} } };
  function hwnd() {
    const w = win(); if (!w || w.isDestroyed()) return '';
    const b = w.getNativeWindowHandle();
    return b.length >= 8 ? b.readBigUInt64LE(0).toString() : String(b.readUInt32LE(0));
  }
  function start() {
    want = true;
    if (P) return st;
    const exe = findExe();
    if (!exe) { st = { state: 'error', msg: process.platform === 'win32' ? 'klm-engine.exe tidak ada di instalasi ini' : 'khusus Windows' }; return st; }
    st = { state: 'starting' };
    // fd 3 = keluaran MPEG-TS output native (streaming) → diteruskan ke ffmpeg (-c copy)
    // fd 4 = PCM audio sumber native (file video / capture card) → strip mixer KLM
    const p = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
    P = p; buf = '';
    if (p.stdio[4]) {
      let pb = Buffer.alloc(0);
      p.stdio[4].on('data', (d) => {
        pb = pb.length ? Buffer.concat([pb, d]) : d;
        while (pb.length >= 4) {
          const n = pb.readUInt32LE(0); if (n > 8 * 1024 * 1024) { pb = Buffer.alloc(0); break; }
          if (pb.length < 4 + n) break;
          const f = pb.subarray(4, 4 + n); pb = pb.subarray(4 + n);
          const il = f[0], id = f.toString('latin1', 1, 1 + il), rate = f.readUInt32LE(1 + il), ch = f[5 + il];
          const pcm = Buffer.from(f.subarray(6 + il)); // salinan (pb berikutnya bisa menimpa)
          if (id.startsWith('_mm')) { if (mmSink) try { mmSink(id.slice(3), pcm); } catch (e) {} continue; } // mix-minus tamu Call → proses kamera
          const w = win(); if (w && !w.isDestroyed()) w.webContents.send('nengine:pcm', { id, rate, ch, pcm });
        }
      });
      p.stdio[4].on('error', () => {});
    }
    if (p.stdio[3]) { p.stdio[3].on('data', (b) => { tsBytes += b.length; for (const f of tsTaps) { try { f(b); } catch (e) {} } }); p.stdio[3].on('error', (e) => log('[nengine] fd3: ' + e.message)); }
    else log('[nengine] fd3 tidak tersedia');
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const s = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!s) continue;
        if (s.startsWith('uack ')) { const a = s.split(' '); onAck(a[1], +a[2]); continue; } // tidak diteruskan (sering)
        if (s.startsWith('cfr ')) { onCfr(s.split(' ')); continue; }
        if (s.startsWith('cbuf ')) { onCbuf(s.split(' ')); continue; }
        if (s.startsWith('ready ')) {
          st = { state: 'ready', adapter: s.slice(6) }; restarts = 0; write('parent ' + hwnd()); log('[nengine] siap: ' + s.slice(6));
          const k = k32(); hProc = k ? k.OpenProcess(0x40 /* PROCESS_DUP_HANDLE */, 0, p.pid) : 0;
          if (utcOn) { resendTk(); if (onUtcWant) onUtcWant(); }
          const sm = segModelPath(); if (sm) write('segmodel ' + sm); else log('[nengine] model Latar AI tidak ditemukan — Latar AI memakai jalur biasa');
          if (resumeQ.length) setTimeout(resumeOuts, 2500);
        }
        else if (/^opipe /.test(s)) pipeOpen(s.split(' ')[1], unhex(s.split(' ')[2]));
        else if (/^(err|uerr|oerr|ostarted|ostopped|kerr|camerr|srcerr|naerr|segmodel|luterr|obr) /.test(s)) { log('[nengine] ' + s); if (/^(oerr|ostarted|ostopped|obr) /.test(s)) outEv(s); if (/^ostopped /.test(s)) pipeEnd(s.split(' ')[1]); }
        toWin(s);
      }
    });
    p.stderr.on('data', (d) => log('[nengine] stderr ' + String(d).slice(0, 300)));
    p.on('error', (e) => { st = { state: 'error', msg: e.message }; toWin('exit error'); });
    p.on('exit', (code) => {
      if (P !== p) return; P = null; log('[nengine] mesin berhenti, kode ' + code);
      // Tahap 3: output yang sedang berjalan dicatat — bila tampilan tidak ada saat mesin siap lagi, proses utama yang melanjutkannya
      queueResume([...outsM.values()].filter((o) => o.ok && !o.stopping));
      outsM.clear();
      dropUtc(); camDropAll(); if (hProc && k32()) { try { k32().CloseHandle(hProc); } catch (e) {} } hProc = 0;
      toWin('exit ' + code);
      // mesin native = inti siaran → selalu dinyalakan lagi (jeda bertambah sampai maks. 10 dtk bila gagal berulang)
      if (want) { restarts++; st = { state: 'restarting', msg: 'mesin native berhenti (kode ' + code + ')' }; setTimeout(() => { if (want && !P) { start(); toWin('restart'); } }, Math.min(10000, 800 * restarts)); }
      else st = { state: 'off' };
    });
    return st;
  }
  // ---- Tahap 3: mesin dijalankan ulang saat tampilan tidak ada (crash / dimuat ulang) → rekaman & live dilanjutkan di sini ----
  // Tampilan yang hidup melanjutkan sendiri (record.js autoResume); proses utama hanya turun tangan bila tampilan tidak menjawab.
  let resumeQ = []; let lastHb = 0, exitEpoch = 0, resT = null;
  function queueResume(list) {
    const add = list.filter((o) => o.kind === 'file' || o.kind === 'iso' || o.kind === 'ts').map((o) => Object.assign({}, o));
    if (!add.length) return;
    if (!resumeQ.length) exitEpoch = uiEpoch();
    for (const o of add) if (!resumeQ.some((x) => x.id === o.id)) resumeQ.push(o);
    clearTimeout(resT); resT = setTimeout(resumeOuts, 3000);
  }
  function resumeOuts() {
    if (!resumeQ.length || !P || st.state !== 'ready') return; // mesin belum siap → dicoba lagi saat "ready"
    const q = resumeQ; resumeQ = [];
    // tampilan yang sama (tidak crash / dimuat ulang sejak mesin berhenti) masih hidup → ia yang melanjutkan (record.js autoResume)
    if (uiAlive() && uiEpoch() === exitEpoch) { log('[nengine] mesin siap lagi — tampilan aktif, output dilanjutkan tampilan'); return; }
    let ts = 0;
    for (const o of q) {
      const a = o.line.split(' ');
      if (o.kind === 'file' || o.kind === 'iso') { // rekaman → file baru di sebelahnya (file lama utuh, MP4 terfragmentasi)
        const pth = o.path || ''; const m = /^(.*?)(?:-lanjut(\d+))?(\.[^.\\/]+)?$/.exec(pth); const n = m && m[2] ? +m[2] + 1 : 1;
        const np = m ? m[1] + '-lanjut' + n + (m[3] || '') : pth + '-lanjut';
        a[9] = Buffer.from(np, 'utf8').toString('hex');
      } else ts++;
      const line = a.join(' ');
      if (OK.test(line)) { outTrack(line); write(line); log('[nengine] output dilanjutkan proses utama (tampilan tidak ada): ' + o.id + ' ' + o.kind); }
    }
    try { onResumed({ ts }); } catch (e) {}
    setTimeout(() => toWin('oresumed'), 1500); // tampilan (yang baru dimuat) mengambil alih output yang dilanjutkan
  }
  function stop() { want = false; if (P) { write('quit'); const p = P; setTimeout(() => { try { p.kill(); } catch (e) {} }, 800); } }

  ipcMain.handle('nengine:start', () => start());
  ipcMain.handle('nengine:stop', () => { stop(); return true; });
  ipcMain.handle('nengine:outs', () => [...outsM.values()].filter((o) => o.ok && !o.stopping).map((o) => Object.assign({}, o, { ageMs: Date.now() - o.t0 })));
  // KLM Native M4: layar untuk monitor luar milik mesin (piksel fisik — mesin tidak memakai skala DPI Chromium)
  ipcMain.handle('nengine:displays', () => screen.getAllDisplays().map((d, i) => { let b = d.bounds; try { if (process.platform === 'win32') b = screen.dipToScreenRect(null, d.bounds); } catch (e) {} return { index: i, x: b.x, y: b.y, w: b.width, h: b.height, primary: d.id === screen.getPrimaryDisplay().id }; }));
  ipcMain.handle('nengine:status', () => Object.assign({ available: !!findExe(), utc: utcOn, utcErr, koffi: !!k32(), tsBytes, taps: tsTaps.size }, st));
  ipcMain.on('nengine:utc', (e, on) => setUtc(on));
  // Fase 6: gambar yang sudah dirender KLM (SVG / gambar internet) → tekstur mesin native
  ipcMain.on('nengine:raster', (e, id, w, h, data) => {
    if (!P || st.state !== 'ready' || !P.stdin.writable || !/^\w{1,64}$/.test(String(id))) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    w |= 0; h |= 0; if (!b || w < 1 || h < 1 || w > 8192 || h > 8192 || b.length < w * h * 4) return;
    P.stdin.write('srcimg ' + id + ' ' + w + ' ' + h + ' ' + (w * h * 4) + '\n'); P.stdin.write(b.subarray(0, w * h * 4));
  });
  // LUT 3D per input (preset bawaan / file .cube): N³ × RGBA16 → Texture3D mesin native
  ipcMain.on('nengine:lut', (e, id, n, data) => {
    if (!P || st.state !== 'ready' || !P.stdin.writable || !/^[\w.-]{1,64}$/.test(String(id))) return;
    n |= 0; if (!n) { P.stdin.write('lut3 ' + id + ' -\n'); return; } // LUT dilepas
    if (n < 2 || n > 65) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    const nb = n * n * n * 8; if (!b || b.length < nb) return;
    P.stdin.write('lut3 ' + id + ' ' + n + ' ' + nb + '\n'); P.stdin.write(b.subarray(0, nb));
  });
  // Fase 8: mask latar AI (8-bit, kecil, per frame) dari model segmentasi KLM → mesin native
  ipcMain.on('nengine:segm', (e, id, w, h, data) => {
    if (!P || st.state !== 'ready' || !P.stdin.writable || !/^[\w.-]{1,64}$/.test(String(id))) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    w |= 0; h |= 0; if (!b || w < 1 || h < 1 || w > 2048 || h > 2048 || b.length < w * h) return;
    if (P.stdin.writableLength > 4 * 1024 * 1024) return; // mesin tertinggal → lewati frame mask ini
    P.stdin.write('segm ' + id + ' ' + w + ' ' + h + ' ' + (w * h) + '\n'); P.stdin.write(b.subarray(0, w * h));
  });
  // Fase 6: gambar dari internet diunduh sekali ke cache lokal (tanpa batas CORS) lalu dibuka mesin native
  const dl = new Map();
  ipcMain.handle('nengine:download', (e, url) => {
    url = String(url || '');
    if (!/^https?:\/\//i.test(url)) return null;
    if (dl.has(url)) return dl.get(url);
    const job = (async () => {
      const crypto = require('crypto'), dir = path.join(app.getPath('temp'), 'klm-media');
      fs.mkdirSync(dir, { recursive: true });
      const ext = (/\.(png|jpe?g|gif|bmp|webp|tiff?|svg)(?:[?#]|$)/i.exec(url) || [0, 'img'])[1].toLowerCase();
      const f = path.join(dir, crypto.createHash('sha1').update(url).digest('hex').slice(0, 20) + '.' + ext);
      if (fs.existsSync(f) && fs.statSync(f).size > 0) return f;
      const r = await net.fetch(url, { headers: { 'User-Agent': 'KLM' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const ab = await r.arrayBuffer(); if (ab.byteLength > 200 * 1024 * 1024) throw new Error('terlalu besar');
      fs.writeFileSync(f, Buffer.from(ab));
      return f;
    })().catch((er) => { dl.delete(url); log('[nengine] unduh ' + url + ': ' + er.message); return null; });
    dl.set(url, job);
    return job;
  });
  // Fase 4b: audio Program (PCM s16le stereo 48 kHz) untuk output native
  ipcMain.on('nengine:aud', (e, data) => {
    if (!P || st.state !== 'ready' || !P.stdin.writable) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!b || !b.length || b.length > 1024 * 1024 || P.stdin.writableLength > 32 * 1024 * 1024) return;
    P.stdin.write('aud ' + b.length + '\n'); P.stdin.write(b);
  });
  // KLM Native M2: PCM sumber dari KLM (bus tampilan, input ber-efek) → mixer audio native
  function apcm(id, data) {
    if (!P || st.state !== 'ready' || !P.stdin.writable || !/^[\w.-]{1,64}$/.test(String(id || ''))) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!b || !b.length || b.length > 1024 * 1024 || P.stdin.writableLength > 32 * 1024 * 1024) return;
    P.stdin.write('apcm ' + id + ' 48000 2 ' + b.length + '\n'); P.stdin.write(b);
  }
  ipcMain.on('nengine:apcm', (e, id, data) => apcm(id, data));
  ipcMain.on('nengine:hb', () => { lastHb = Date.now(); }); // tampilan hidup (Tahap 3)
  // Fase 4a/10: frame H.264 KLMCAM (dari WebRTC di mixer) → dekoder GPU mesin native. ts = cap waktu RTP (satuan 100 ns)
  const kst = { port: 0, ipc: 0, written: 0, skipped: 0, ports: 0, raw: 0 };
  function kencWrite(id, key, ts, data) {
    if (!P || st.state !== 'ready' || !P.stdin.writable || !/^\w{1,40}$/.test(String(id))) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!b || !b.length || b.length > 8 * 1024 * 1024) return;
    // mesin tertinggal → jangan menumpuk memori. Frame yang dilewati dikenali mesin (frame_num) → menunggu frame kunci, tanpa bercak
    if (P.stdin.writableLength > 8 * 1024 * 1024) { kst.skipped++; return; }
    kst.written++;
    P.stdin.write('kenc ' + id + ' ' + (key ? 1 : 0) + ' ' + Math.max(0, Math.round(+ts || 0)) + ' ' + b.length + '\n');
    P.stdin.write(b);
  }
  // KLMCAM jalur baru: frame jadi (sudah didekode Chromium) → mesin. Frame mandiri: bila mesin/pipa tertinggal cukup dilewati
  function krawWrite(m) {
    if (!P || st.state !== 'ready' || !P.stdin.writable || !/^\w{1,40}$/.test(String(m.id))) return;
    const d = m.buf, b = d instanceof ArrayBuffer ? Buffer.from(d) : ArrayBuffer.isView(d) ? Buffer.from(d.buffer, d.byteOffset, d.byteLength) : Buffer.isBuffer(d) ? d : null;
    const w = m.w | 0, h = m.h | 0, fmt = m.fmt === 2 ? 2 : 0;
    if (!b || w < 2 || h < 2 || w > 8192 || h > 8192 || b.length < (fmt === 2 ? w * h * 4 : w * h * 3 / 2) || b.length > 64 * 1024 * 1024) return;
    if (P.stdin.writableLength > Math.max(8 * 1024 * 1024, b.length * 3)) { kst.skipped++; return; }
    kst.written++; kst.raw++;
    P.stdin.write('kraw ' + m.id + ' ' + fmt + ' ' + w + ' ' + h + ' ' + (m.hd ? 1 : 0) + ' ' + (m.full ? 1 : 0) + ' ' + Math.max(0, Math.round(+m.ts || 0)) + ' ' + b.length + '\n');
    P.stdin.write(b);
  }
  ipcMain.on('nengine:kenc', (e, id, key, ts, data) => { kst.ipc++; kencWrite(id, key, ts, data); });
  // jalur langsung dari pekerja KLMCAM di mixer (MessagePort) — tidak menunggu thread utama halaman
  ipcMain.on('nengine:kport', (e) => {
    const port = e.ports && e.ports[0]; if (!port) return; kst.ports++;
    port.on('message', (ev) => { const m = ev && ev.data; kst.port++; if (!m || !m.id || !m.buf) return; if (m.raw) krawWrite(m); else kencWrite(m.id, m.key, m.ts != null ? m.ts : (m.n || 0) * 333333, m.buf); });
    port.start();
  });
  ipcMain.on('nengine:cmd', (e, lines) => {
    for (const l of [].concat(lines || [])) if (typeof l === 'string' && OK.test(l)) { if (l.startsWith('ostart ') || l.startsWith('ostop ')) outTrack(l); write(l); }
  });
  // id sumber tangkap layar ("screen:<id>:0") → koordinat desktop fisik layar tsb (untuk DXGI Desktop Duplication)
  ipcMain.handle('nengine:screen-rect', async (e, sourceId) => {
    try {
      if (!/^screen:/.test(sourceId || '')) return null;
      const src = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })).find((s) => s.id === sourceId);
      const ds = screen.getAllDisplays();
      const d = (src && ds.find((x) => String(x.id) === String(src.display_id))) || (ds.length === 1 ? ds[0] : null);
      if (!d) return null;
      const r = screen.dipToScreenRect(null, d.bounds);
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    } catch (err) { return null; }
  });
  app.on('before-quit', () => stop());
  return {
    start, stop, status: () => st, available: () => !!findExe(),
    // dipakai utc-osr.js
    utcWants: () => utcOn && !!P && st.state === 'ready', utcPush, utcTk, onUtcWant: (fn) => { onUtcWant = fn; },
    // dipakai hub.js (streaming output native): terima potongan MPEG-TS dari mesin
    tsTap: (fn) => { tsTaps.add(fn); return () => tsTaps.delete(fn); },
    // KLM Native N1: aliran output pipa (SRT/NDI); fn(null) = output berhenti. Kepala aliran dikirim dulu.
    pipeTap: (id, fn) => { const p = pipes.get(id); if (!p) return null; if (p.hdrLen) try { fn(Buffer.concat(p.hdr), true); } catch (e) {} p.taps.add(fn); return () => p.taps.delete(fn); },
    extPush, ready: () => !!P && st.state === 'ready', kstats: () => Object.assign({}, kst),
    onMm: (fn) => { mmSink = fn; }, lastHb: () => lastHb,
    apcm, write: (l) => { if (typeof l === 'string' && OK.test(l)) write(l); }, // KLM N6: proses kamera terpisah
    // output yang sedang berjalan (rekam/streaming) & hentikan output yatim (siaran yang tampilannya tidak kembali)
    outs: () => [...outsM.values()].filter((o) => o.ok && !o.stopping), ostop: (id) => { if (/^\w{1,64}$/.test(String(id)) && outsM.has(id)) { outTrack('ostop ' + id); write('ostop ' + id); } }
  };
}

module.exports = { setup, findExe };
