/*
 * KLM - Server lokal (100% offline)
 * - HTTP  : UI mixer, halaman HP (KLMCAM, Remote), KLM API
 * - HTTPS : untuk kamera HP lewat browser biasa (butuh secure context)
 * - WS    : signaling WebRTC KLMCAM + remote + relay API
 * - TCP   : KLM API teks (FUNCTION / XML / TALLY / SUBSCRIBE)
 * Bisa jalan di dalam Electron maupun `node electron/server.js` (mode web).
 */
'use strict';
const http = require('http');
const https = require('https');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const hub = require('./hub');
const createUtc = require('./utc');
const createScore = require('./score');
const license = require('./license').create({ configDir });

const ROOT = path.join(__dirname, '..');
const DEFAULTS = { httpPort: 8620, httpsPort: 8621, tcpPort: 8622, mirrorPort: 8624 };
const mirror = require('./mirror').create();
mirror.licensed = () => license.licensed(); // Mirroring HP terkunci tanpa lisensi

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.m4v': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.wasm': 'application/wasm', '.mjs': 'text/javascript; charset=utf-8', '.tflite': 'application/octet-stream', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.woff2': 'font/woff2', '.ttf': 'font/ttf'
};

// ---------- konfigurasi ----------
function configDir() {
  const d = process.env.KLM_CONFIG_DIR || path.join(os.homedir(), '.klm-mix');
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
  return d;
}
function loadConfig() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(path.join(configDir(), 'server.json'), 'utf8'))); }
  catch (e) { return Object.assign({}, DEFAULTS); }
}
function saveConfig(cfg) {
  try { fs.writeFileSync(path.join(configDir(), 'server.json'), JSON.stringify(cfg, null, 2)); } catch (e) {}
}
function localIPs() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) for (const a of ifs[name] || []) {
    if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address });
  }
  return out;
}
function readCert() {
  const dir = configDir();
  try { return { key: fs.readFileSync(path.join(dir, 'cert-key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) }; } catch (e) { return null; }
}
// Sertifikat dibuat sekali di proses terpisah (RSA 2048 di JS bisa memakan beberapa detik) → aplikasi tetap langsung terbuka.
function makeCert() {
  return new Promise((resolve) => {
    try {
      const { spawn } = require('child_process');
      const p = spawn(process.execPath, [path.join(__dirname, 'gencert.js'), configDir()], { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }), stdio: 'ignore', windowsHide: true });
      const t = setTimeout(() => { try { p.kill(); } catch (e) {} resolve(null); }, 60000);
      p.on('exit', () => { clearTimeout(t); resolve(readCert()); });
      p.on('error', () => { clearTimeout(t); resolve(null); });
    } catch (e) { resolve(null); }
  });
}

// ---------- state relay ----------
let nextId = 1;
const clients = new Map(); // id -> {ws, role, name, slot}
let mixerId = null;
// KLM N6: proses kamera terpisah (jendela tersembunyi "camhost") memegang koneksi WebRTC KLMCAM/Call. Pesan sinyal HP diteruskan ke
// PEMILIK koneksinya (yang terakhir mengirim cam-start/call-start: mixer atau camhost). Tampilan KLM dimuat ulang → HP milik camhost
// tidak diberi "mixer-gone" (videonya tetap mengalir ke mesin native); camhost berhenti → HP-nya diberi "mixer-gone" & mixer mengambil alih.
let camhostId = null;
const CAMHOST_TOKEN = require('crypto').randomBytes(18).toString('hex');
const camOwner = new Map(); // id HP → id pemilik koneksi (mixerId / camhostId)
const camhost = () => { const c = camhostId && clients.get(camhostId); return c ? c.ws : null; };
const isCam = (c) => c && (c.role === 'camera' || c.role === 'guest');
const pending = new Map(); // reqId -> {resolve, timer}
let reqSeq = 1;
let tallyStr = '';
let lastState = null;
let obs = null; // server kompatibel obs-websocket v5
let tvOn = false; // Program KLM boleh ditarik Layar TV Masjid (WHEP /klm/whep) — diatur mixer
const tcpSubs = new Set();
let utc = null; // UTC KLM Acara (menyatu)
let score = null; // UTC KLM Scoreboard olahraga (menyatu, port sendiri)
const scoreStatus = () => (score ? score.status() : { port: 0 });

function send(ws, obj) { try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch (e) {} }
function mixer() { const c = mixerId && clients.get(mixerId); return c ? c.ws : null; }

function callMixer(msg, timeout = 4000) {
  return new Promise((resolve) => {
    const m = mixer();
    if (!m) return resolve({ ok: false, msg: 'Mixer belum siap' });
    const reqId = 'r' + (reqSeq++);
    const timer = setTimeout(() => { pending.delete(reqId); resolve({ ok: false, msg: 'Timeout' }); }, timeout);
    pending.set(reqId, { resolve, timer });
    send(m, Object.assign({}, msg, { reqId, from: 'server' }));
  });
}

function onWsConnection(ws, req) {
  const id = 'c' + (nextId++);
  const info = { ws, role: 'unknown', name: '', slot: 0, ip: (req.socket.remoteAddress || '').replace('::ffff:', '') };
  clients.set(id, info);
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    if (msg.t === 'hello') {
      info.role = msg.role; info.name = msg.name || ''; info.slot = msg.slot || 0; info.meta = msg.meta || {};
      if (msg.role === 'camera' && !license.licensed()) { // KLMCAM terkunci tanpa lisensi
        send(ws, { t: 'locked', feature: 'KLMCAM', msg: 'KLMCAM memerlukan lisensi KLM. Aktifkan di komputer KLM: Bantuan → Lisensi.' });
        return setTimeout(() => { try { ws.close(4003, 'license'); } catch (e) {} }, 300);
      }
      if (msg.role === 'camhost') {
        if (!isLoopback(req) || msg.token !== CAMHOST_TOKEN) { try { ws.close(4003, 'camhost'); } catch (e) {} return; } // hanya proses kamera KLM sendiri
        if (camhostId && camhostId !== id) { const old = clients.get(camhostId); if (old) try { old.ws.close(4000, 'camhost baru'); } catch (e) {} }
        camhostId = id;
        for (const [cid, c] of clients) if (cid !== id && isCam(c)) send(ws, { t: 'peer-join', id: cid, role: c.role, name: c.name, slot: c.slot, ip: c.ip, meta: c.meta });
        const m = mixer(); if (m) send(m, { t: 'camhost', on: true });
        send(ws, { t: 'welcome', id, mixer: !!mixer() });
        return;
      }
      if (msg.role === 'mixer') {
        mixerId = id;
        if (camhost()) send(ws, { t: 'camhost', on: true, owned: [...camOwner].filter(([, o]) => o === camhostId).map(([p]) => p) }); // SEBELUM peer-join: HP milik camhost tidak direbut
        if (utc) setTimeout(() => { utc.onMixerState(); send(ws, { t: 'utc-status', status: utc.status() }); }, 50);
        setTimeout(() => send(ws, { t: 'score-status', status: scoreStatus() }), 60);
        // beri tahu mixer semua klien yang sudah ada
        for (const [cid, c] of clients) if (cid !== id && c.role !== 'unknown' && c.role !== 'camhost')
          send(ws, { t: 'peer-join', id: cid, role: c.role, name: c.name, slot: c.slot, ip: c.ip, meta: c.meta });
      } else {
        const m = mixer();
        if (m) send(m, { t: 'peer-join', id, role: info.role, name: info.name, slot: info.slot, ip: info.ip, meta: info.meta });
        const h = camhost(); if (h && isCam(info)) send(h, { t: 'peer-join', id, role: info.role, name: info.name, slot: info.slot, ip: info.ip, meta: info.meta });
        if (lastState && info.role === 'remote') send(ws, lastState);
      }
      send(ws, { t: 'welcome', id, mixer: !!mixer() || (isCam(info) && !!camhost()), ips: localIPs() });
      return;
    }
    if (id === camhostId) { // pesan dari proses kamera terpisah
      if (msg.t === 'ch-ev') { const m = mixer(); if (m) send(m, msg); return; }
      if (msg.to) { const c = clients.get(msg.to); if (c) { if (msg.t === 'cam-start' || msg.t === 'call-start') camOwner.set(msg.to, id); send(c.ws, msg); } return; }
      return;
    }
    if (id === mixerId) {
      // pesan dari mixer
      if (msg.t === 'ch-cmd') { const h = camhost(); if (h) send(h, msg); else if (msg.reqId) send(ws, { t: 'ch-ev', reqId: msg.reqId, err: 'camhost tidak aktif' }); return; }
      if (msg.to && (msg.t === 'cam-start' || msg.t === 'call-start')) camOwner.set(msg.to, id);
      if (msg.t === 'tv-state') { tvOn = !!msg.on; return; }
      if (msg.t === 'obs-ev') { if (obs) obs.event(msg.type, msg.data, msg.intent); return; } // obs-websocket v5 (KLM Native M6)
      if (msg.t === 'fn-res' || msg.t === 'xml-res' || msg.t === 'utc-res' || msg.t === 'tv-res' || msg.t === 'obs-res') {
        if (msg.to && msg.to !== 'server') { const c = clients.get(msg.to); if (c) send(c.ws, msg); return; }
        const p = pending.get(msg.reqId);
        if (p) { clearTimeout(p.timer); pending.delete(msg.reqId); p.resolve(msg); }
        return;
      }
      if (msg.t === 'tally-str') {
        if (msg.str !== tallyStr) { tallyStr = msg.str; for (const s of tcpSubs) s.write('TALLY OK ' + tallyStr + '\r\n'); }
        return;
      }
      if (msg.t === 'state') { lastState = msg; if (utc) utc.onMixerState(); }
      if (msg.t === 'score-cmd') { const r = score ? score.cmd(msg.c) : { ok: false, error: 'Scoreboard tidak aktif' }; if (msg.reqId) send(ws, { t: 'score-cmd-res', reqId: msg.reqId, res: r }); return; }
      if (msg.t === 'utc-cmd' && utc) { const r = utc.klmCmd(msg.cmd || {}); if (msg.reqId) send(ws, { t: 'utc-cmd-res', reqId: msg.reqId, res: r }); return; }
      if (msg.to) { const c = clients.get(msg.to); if (c) send(c.ws, msg); return; }
      if (msg.bcast) { for (const [cid, c] of clients) if (cid !== id && (msg.bcast === 'all' || c.role === msg.bcast)) send(c.ws, msg); return; }
      return;
    }
    // pesan sinyal WebRTC HP → pemilik koneksinya (camhost); lainnya → mixer
    if (msg.t === 'signal' && isCam(info) && camOwner.get(id) === camhostId && camhost()) { msg.from = id; send(camhost(), msg); return; }
    // pesan dari klien lain → mixer
    const m = mixer();
    if (!m) { if (msg.reqId) send(ws, { t: 'fn-res', reqId: msg.reqId, ok: false, msg: 'Mixer belum siap' }); return; }
    msg.from = id;
    send(m, msg);
  });
  ws.on('close', () => {
    clients.delete(id);
    if (info.role === 'camhost') {
      for (const [p, o] of [...camOwner]) if (o === id) { camOwner.delete(p); const c = clients.get(p); if (c) send(c.ws, { t: 'mixer-gone' }); } // HP menunggu cam-start dari mixer
      if (id === camhostId) { camhostId = null; const m = mixer(); if (m) send(m, { t: 'camhost', on: false }); }
      return;
    }
    camOwner.delete(id);
    if (id === mixerId) {
      mixerId = null; lastState = null; tvOn = false;
      if (utc) utc.onMixerState();
      for (const [cid, c] of clients) if (!(camhost() && camOwner.get(cid) === camhostId)) send(c.ws, { t: 'mixer-gone' }); // KLMCAM milik camhost tetap tersambung
      for (const [p, o] of [...camOwner]) if (o === id) camOwner.delete(p);
    } else { const m = mixer(); if (m) send(m, { t: 'peer-leave', id }); const h = camhost(); if (h && isCam(info)) send(h, { t: 'peer-leave', id }); }
  });
}

// ---------- HTTP ----------
const SC = require('./static-cache');
function serveFile(req, res, file, extraHeaders) {
  // berkas aplikasi (halaman HP, skrip, ikon): dari memori — tidak bisa tertahan; berkas pengguna tetap dialirkan
  const mem = SC.covered(file) ? SC.get(file) : null;
  if (mem) return SC.serve(req, res, mem, Object.assign({ 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' }, extraHeaders || {}));
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404 Tidak ditemukan'); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    // validator → buka berikutnya cukup "304 tidak berubah" & hasil kompilasi skrip (code cache) dipakai ulang
    const etag = '"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
    const headers = Object.assign({ 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'ETag': etag, 'Last-Modified': new Date(st.mtimeMs).toUTCString(), 'Access-Control-Allow-Origin': '*' }, extraHeaders || {});
    const range = req.headers.range;
    if (!range && req.headers['if-none-match'] === etag) { res.writeHead(304, { 'ETag': etag, 'Cache-Control': headers['Cache-Control'], 'Access-Control-Allow-Origin': '*' }); return res.end(); }
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (isNaN(start) || start >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      end = Math.min(end, st.size - 1);
      headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
      headers['Content-Length'] = end - start + 1;
      res.writeHead(206, headers);
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      headers['Content-Length'] = st.size;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    }
  });
}

// ---------- kerangka aplikasi cepat ----------
// index.html disajikan dengan CSS di-inline dan semua skrip (defer) digabung menjadi satu bundle yang diunduh
// paralel (preload) tapi baru dijalankan setelah layar pembuka tergambar: 1 permintaan (bukan ±25), jendela tidak
// lagi kosong/gelap saat skrip dikompilasi. KLM_NOBUNDLE=1 mematikan.
const shell = { key: '', html: null, js: null, etag: '' };
function appShell() {
  if (process.env.KLM_NOBUNDLE) return null;
  const idx = path.join(ROOT, 'src', 'index.html'), cssF = path.join(ROOT, 'src', 'css', 'app.css');
  let html; try { html = fs.readFileSync(idx, 'utf8'); } catch (e) { return null; }
  const srcs = []; html.replace(/<script src="([^"]+)" defer><\/script>/g, (m, x) => { srcs.push(x); return m; });
  const fileOf = (x) => (x.startsWith('/src/') ? path.join(ROOT, x) : path.join(ROOT, 'web', x.slice(1)));
  const files = [idx, cssF].concat(srcs.map(fileOf));
  let key = '';
  for (const f of files) { try { const st = fs.statSync(f); key += st.size + ':' + st.mtimeMs + '|'; } catch (e) { return null; } }
  if (key === shell.key && shell.html) return shell;
  try {
    let js = "'use strict';\n";
    for (const x of srcs) js += '\n// ==== ' + x + ' ====\ntry {\n' + fs.readFileSync(fileOf(x), 'utf8') + "\n} catch (e) { console.error('[KLM] modul " + x + " gagal', e); }\n";
    const etag = require('crypto').createHash('sha1').update(js).digest('hex').slice(0, 16);
    const css = fs.readFileSync(cssF, 'utf8');
    let first = true;
    html = html.replace(/<script src="[^"]+" defer><\/script>\n?/g, () => { if (!first) return ''; first = false; return '<script>(function () { var done = false, go = function () { if (done) return; done = true; var s = document.createElement("script"); s.src = "/app.bundle.js?v=' + etag + '"; document.body.appendChild(s); }; requestAnimationFrame(function () { setTimeout(go, 0); }); setTimeout(go, 120); })();</script>\n'; })
      .replace('<link rel="stylesheet" href="/src/css/app.css">', () => '<link rel="preload" href="/app.bundle.js?v=' + etag + '" as="script">\n<link rel="preload" href="/jakarta.woff" as="font" type="font/woff" crossorigin>\n<style>\n' + css + '\n</style>');
    Object.assign(shell, { key, html: Buffer.from(html), js: Buffer.from(js), etag });
    return shell;
  } catch (e) { console.warn('[KLM] bundle gagal', e.message); return null; }
}
function sendShell(req, res, buf, type, etag) {
  const h = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'ETag': '"' + etag + '"' };
  if (req.headers['if-none-match'] === h.ETag) { res.writeHead(304, h); return res.end(); }
  h['Content-Length'] = buf.length; res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : buf);
}

function isLoopback(req) {
  const a = (req.socket.remoteAddress || '').replace('::ffff:', '');
  return /^127\./.test(a) || a === '::1'; // seluruh 127.0.0.0/8 = komputer ini (lapisan UTC memakai 127.0.0.2…)
}

function esc(s) { return String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }

const ROUTES = {
  '/': 'src/index.html', '/index.html': 'src/index.html', '/output': 'src/output.html',
  '/hp': 'web/index.html', '/call': 'web/call.html', '/favicon.ico': 'build/icon-256.png', '/mirror': 'web/mirror.html', '/cam': 'web/camera.html', '/camera': 'web/camera.html', '/remote': 'web/remote.html', '/subtitle': 'web/subtitle.html'
};

// ---------- lisensi per perangkat ----------
function readJsonBody(req, limit = 16384) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (d) => { b += d; if (b.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
async function handleLicense(req, res, p) {
  const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (p === '/api/license' && req.method === 'GET') return send(200, license.status());
  // aktivasi / hapus hanya dari komputer ini sendiri (bukan dari perangkat lain di jaringan)
  if (!isLoopback(req)) return send(403, { ok: false, reason: 'Aktivasi lisensi hanya bisa dari komputer KLM itu sendiri' });
  if (req.method !== 'POST') return send(405, { ok: false });
  if (p === '/api/license/activate') { const b = await readJsonBody(req); const r = license.activate(b.key); notifyLicense(); return send(r.ok ? 200 : 400, r); }
  if (p === '/api/license/remove') { const r = license.remove(); notifyLicense(); return send(200, r); }
  if (p === '/api/license/online') { // aktivasi otomatis: email pembelian lynk.id → server lisensi KLM → kunci untuk Device ID ini
    const b = await readJsonBody(req);
    const email = String(b.email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(400, { ok: false, reason: 'Isi email yang dipakai saat membeli' });
    let j;
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 20000);
      const r = await fetch(require('./license').ONLINE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, deviceId: license.deviceId() }), signal: ctl.signal });
      clearTimeout(tm);
      j = await r.json().catch(() => ({}));
    } catch (e) { return send(502, { ok: false, reason: 'Tidak bisa menghubungi server lisensi. Periksa koneksi internet lalu coba lagi.' }); }
    if (!j || !j.ok || !j.key) return send(400, { ok: false, reason: (j && j.error) || 'Aktivasi online gagal' });
    const r = license.activate(j.key); notifyLicense();
    return send(r.ok ? 200 : 400, Object.assign(r, { key: j.key }));
  }
  return send(404, { ok: false });
}
function notifyLicense() { const m = mixer(); if (m) send(m, { t: 'license', status: license.status() }); }

// ---------- LAYAR TV MASJID: Program KLM sebagai WHEP (WebRTC) ----------
// Gateway Layar TV (MediaMTX, path klm: source whep://127.0.0.1:8620/klm/whep) dan TV di Wi-Fi yang sama menarik
// Program langsung dari KLM — tanpa SRT / ffmpeg. Jawaban meniru MediaMTX: 404 = belum ada siaran, 400 = SDP salah
// (dipakai TV untuk mengecek "sedang tayang"), 201 + Location = tersambung.
const TV_CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'OPTIONS, POST, DELETE', 'Access-Control-Allow-Headers': 'Content-Type, If-Match', 'Access-Control-Expose-Headers': 'Location', 'Cache-Control': 'no-store' };
function readBody(req, max) {
  return new Promise((resolve) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n <= max) parts.push(d); });
    req.on('end', () => resolve(n > max ? null : Buffer.concat(parts).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}
async function handleTvWhep(req, res, p, q) {
  const json = (code, err) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, TV_CORS)); res.end(JSON.stringify({ status: 'error', error: err })); };
  if (req.method === 'OPTIONS') { res.writeHead(204, TV_CORS); return res.end(); }
  const id = p.split('/')[3] || '';
  if (req.method === 'DELETE') { const m = mixer(); if (m && id) send(m, { t: 'tv-bye', id }); res.writeHead(200, TV_CORS); return res.end(); }
  if (req.method !== 'POST' || id) return json(405, 'method not allowed');
  const sdp = await readBody(req, 256 * 1024);
  if (sdp == null) return json(413, 'offer too large');
  if (!mixer() || !tvOn || !license.can('tv')) return json(404, "no stream is available on path 'klm'"); // fitur khusus (lisensi pemilik / berfitur Layar TV)
  if (!/^v=0\r?\n/.test(sdp) || !/\nm=video /.test(sdp)) return json(400, 'invalid SDP');
  // ?fps=30 — TV yang dekodernya tidak sanggup Program penuh meminta fps lebih rendah (box lain tetap fps penuh)
  const fps = Math.max(0, Math.min(60, parseInt((q && q.get('fps')) || '0', 10) || 0));
  // ?h=720 — tinggi gambar maksimum untuk TV yang mendekode di perangkat lunak (box murah): beban dekoder ±¼ dari 1080p60
  const h = Math.max(0, Math.min(2160, parseInt((q && q.get('h')) || '0', 10) || 0));
  const r = await callMixer({ t: 'tv-offer', sdp, fps, h, ip: (req.socket.remoteAddress || '').replace('::ffff:', '') }, 10000);
  if (!r.ok || !r.sdp) return json(r.full ? 503 : 500, r.msg || 'Program KLM belum siap');
  res.writeHead(201, Object.assign({ 'Content-Type': 'application/sdp', Location: '/klm/whep/' + r.id, ETag: '"' + r.id + '"' }, TV_CORS));
  res.end(r.sdp);
}

// waktu pembukaan (laporan Kesehatan): kapan halaman & bundle pertama kali diminta dan selesai dikirim
const bootT = {};
const markBoot = (k, res) => { if (bootT[k + 'Req']) return; bootT[k + 'Req'] = Date.now(); res.once('finish', () => { bootT[k + 'Sent'] = Date.now(); }); };
async function handleHttp(req, res, ports) {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  if (!bootT.firstReq) { bootT.firstReq = Date.now(); bootT.firstPath = p; }
  if (p === '/' || p === '/index.html') markBoot('index', res); else if (p === '/app.bundle.js') markBoot('bundle', res);
  if (p === '/klm/whep' || p.startsWith('/klm/whep/')) return handleTvWhep(req, res, p, u.searchParams);
  // fitur premium tanpa lisensi: UTC Acara (+ overlay), KLMCAM, Mirroring HP
  if (!license.licensed()) {
    const f = (p === '/utc' || p.startsWith('/utc/')) ? 'UTC Acara' : /^\/(cam|camera)(\.html)?$/.test(p) ? 'KLMCAM' : /^\/mirror(\.html)?$/.test(p) ? 'Mirroring HP' : '';
    if (f) { res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(require('./license').lockedHtml(f)); }
  }

  if (p === '/api' || p === '/api/') {
    const fn = u.searchParams.get('Function') || u.searchParams.get('function');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!fn) {
      const r = await callMixer({ t: 'xml' });
      res.writeHead(r.ok === false ? 503 : 200, { 'Content-Type': 'text/xml; charset=utf-8' });
      return res.end(r.xml || '<klm><error>' + esc(r.msg || 'Mixer belum siap') + '</error></klm>');
    }
    if (/^score(cmd)?$/i.test(fn)) {
      const r = score ? score.cmd(u.searchParams.get('Value') || u.searchParams.get('value') || '') : { ok: false, error: 'Scoreboard tidak aktif' };
      res.writeHead(r.ok ? 200 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(r.ok ? 'Function completed successfully.' : ('Error: ' + r.error));
    }
    const params = {};
    for (const [k, v] of u.searchParams) if (k.toLowerCase() !== 'function') params[k] = v;
    const r = await callMixer({ t: 'fn', fn, params });
    res.writeHead(r.ok ? 200 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(r.ok ? 'Function completed successfully.' : ('Error: ' + (r.msg || 'gagal')));
  }
  if (p === '/api/license' || p.startsWith('/api/license/')) return handleLicense(req, res, p);
  if (p === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify(lastState || {}));
  }
  if (p === '/api/mirror/allow') { if (!isLoopback(req)) { res.writeHead(403); return res.end(); } mirror.allow(u.searchParams.get('t'), u.searchParams.get('n')); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
  if (p === '/info') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ app: 'KLM', version: require('../package.json').version, ips: localIPs(), ports: Object.assign({ score: score ? score.port() : 0 }, ports), mixer: !!mixer() }));
  }
  if (utc && (p === '/utc' || p.startsWith('/utc/') || p.startsWith('/uploads/'))) return utc.handle(req, res, p, u.searchParams);
  if (p.startsWith('/hub/')) {
    if (!isLoopback(req)) { res.writeHead(403); return res.end('Forbidden'); }
    return hub.handle(req, res, p);
  }
  if (p === '/localfile') {
    if (!isLoopback(req)) { res.writeHead(403); return res.end('Forbidden'); }
    const f = u.searchParams.get('p');
    if (!f) { res.writeHead(400); return res.end(); }
    return serveFile(req, res, path.normalize(f));
  }
  if (p === '/' || p === '/index.html') {
    // status lisensi disisipkan langsung ke halaman agar fitur terkunci/terbuka sudah benar sejak awal (sebelum skrip lain jalan)
    const st = license.status(), tag = '<script>window.KLM_LIC=' + JSON.stringify({ licensed: !!st.licensed, deviceId: st.deviceId }) + ';</script>';
    const sh = appShell();
    if (sh) return sendShell(req, res, Buffer.from(sh.html.toString('utf8').replace('<head>', '<head>' + tag)), 'text/html; charset=utf-8', 'h' + sh.etag + (st.licensed ? 'L' : 'D'));
    try { const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8').replace('<head>', '<head>' + tag); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(html); } catch (e) {}
  }
  if (p === '/app.bundle.js') { const sh = appShell(); if (sh) return sendShell(req, res, sh.js, 'text/javascript; charset=utf-8', sh.etag); }
  // mesin segmentasi orang (MediaPipe Tasks Vision, ikut terpasang → jalan tanpa internet)
  if (p.startsWith('/vendor/mp/')) { const rel = path.normalize(p.slice(11)); if (rel.startsWith('..') || !/\.(mjs|js|wasm)$/.test(rel)) { res.writeHead(404); return res.end(); } return serveFile(req, res, path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision', rel)); }
  if (ROUTES[p]) return serveFile(req, res, path.join(ROOT, ROUTES[p]));
  if (p.startsWith('/src/') || p.startsWith('/web/') || p.startsWith('/build/')) {
    const full = path.normalize(path.join(ROOT, p));
    if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    return serveFile(req, res, full);
  }
  // aset halaman HP (phone.css, common.js, camera.html, ...) dari folder web/
  if (/^\/[\w.-]+$/.test(p)) {
    const f = path.join(ROOT, 'web', p.slice(1));
    if (fs.existsSync(f)) return serveFile(req, res, f);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('404');
}

// ---------- TCP KLM API ----------
function handleTcp(sock) {
  let buf = '';
  sock.setNoDelay(true);
  sock.on('data', async (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '').trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const [cmd, ...rest] = line.split(' ');
      const C = cmd.toUpperCase();
      if (C === 'FUNCTION') {
        const fn = rest[0];
        const params = {};
        new URLSearchParams(rest.slice(1).join(' ')).forEach((v, k) => { params[k] = v; });
        const r = await callMixer({ t: 'fn', fn, params });
        sock.write(r.ok ? 'FUNCTION OK Completed\r\n' : ('FUNCTION ER ' + (r.msg || 'Error') + '\r\n'));
      } else if (C === 'XML') {
        const r = await callMixer({ t: 'xml' });
        const xml = r.xml || '<klm></klm>';
        sock.write('XML ' + Buffer.byteLength(xml) + '\r\n' + xml);
      } else if (C === 'TALLY') {
        sock.write('TALLY OK ' + tallyStr + '\r\n');
      } else if (C === 'SUBSCRIBE') {
        tcpSubs.add(sock); sock.write('SUBSCRIBE OK ' + (rest[0] || 'TALLY') + '\r\n');
        sock.write('TALLY OK ' + tallyStr + '\r\n');
      } else if (C === 'UNSUBSCRIBE') {
        tcpSubs.delete(sock); sock.write('UNSUBSCRIBE OK ' + (rest[0] || 'TALLY') + '\r\n');
      } else if (C === 'VERSION') {
        sock.write('VERSION OK KLM ' + require('../package.json').version + '\r\n');
      } else if (C === 'QUIT') {
        sock.end();
      } else sock.write(C + ' ER Perintah tidak dikenal\r\n');
    }
  });
  sock.on('close', () => tcpSubs.delete(sock));
  sock.on('error', () => tcpSubs.delete(sock));
}

function listen(server, port, tries = 6) {
  return new Promise((resolve) => {
    const attempt = (p, n) => {
      const onErr = (e) => {
        server.removeListener('listening', onOk);
        if (e.code === 'EADDRINUSE' && n > 0) attempt(p + 10, n - 1);
        else { console.warn('[KLM] gagal listen', p, e.message); resolve(0); }
      };
      const onOk = () => { server.removeListener('error', onErr); resolve(p); };
      server.once('error', onErr);
      server.once('listening', onOk);
      server.listen(p, '0.0.0.0');
    };
    attempt(port, tries);
  });
}

async function start(opts) {
  try { SC.preload(path.join(ROOT, 'web')); SC.preload(path.join(ROOT, 'src', 'utc')); SC.preload(path.join(ROOT, 'src', 'score')); } catch (e) {}
  const cfg = Object.assign(loadConfig(), opts || {});
  hub.setConfig(loadConfig);
  const ports = { http: 0, https: 0, tcp: 0, mirror: 0 };
  if (!utc) {
    try {
      utc = createUtc({
        dataDir: path.join(configDir(), 'utc'), pubDir: path.join(ROOT, 'src', 'utc'), localIPs, port: () => ports.http,
        mixer: { call: callMixer, getState: () => lastState, connected: () => !!mixer(), version: require('../package.json').version }
      });
    } catch (e) { console.warn('[KLM] UTC KLM Acara gagal dimuat:', e); }
    if (utc) utc.onState(() => { const m = mixer(); if (m) send(m, { t: 'utc-status', status: utc.status() }); });
  }
  if (!score && !process.env.KLM_NO_SCORE) {
    try {
      score = createScore({ licensed: () => license.licensed(), lockedHtml: () => require('./license').lockedHtml('UTC Score'), dataDir: path.join(configDir(), 'score'), pubDir: path.join(ROOT, 'src', 'score'), localIPs, mixPort: () => ports.http, bridgeFile: path.join(ROOT, 'web', 'klm-bridge.js') });
      let t = null;
      score.onChange(() => { clearTimeout(t); t = setTimeout(() => { const m = mixer(); if (m) send(m, { t: 'score-status', status: score.status() }); }, 300); });
      score.start(cfg.scorePort).then(() => { const m = mixer(); if (m) send(m, { t: 'score-status', status: score.status() }); });
    } catch (e) { console.warn('[KLM] Scoreboard gagal dimuat:', e); score = null; }
  }
  if (!obs && cfg.obsWs !== false && !process.env.KLM_NO_OBSWS) {
    try {
      obs = require('./obsws').start({
        port: +cfg.obsPort || 4455, password: cfg.obsPassword || '', log: (m) => console.log('[KLM] ' + m),
        call: async (req, data, stats) => { const r = await callMixer({ t: 'obs', req, data, stats }, 8000); return r.ok === false && r.msg === 'Mixer belum siap' ? { ok: false, code: 207, msg: r.msg } : r; }
      });
    } catch (e) { console.warn('[KLM] obs-websocket gagal dimulai:', e.message); }
  }
  const wssA = new WebSocketServer({ noServer: true });
  wssA.on('connection', onWsConnection);
  const upgrade = (req, socket, head) => {
    if (req.url.startsWith('/hub/out')) {
      if (!isLoopback(req)) return socket.destroy();
      return hub.wssOut.handleUpgrade(req, socket, head, (ws) => hub.wssOut.emit('connection', ws, req));
    }
    if (req.url.startsWith('/mirror-feed')) { if (!isLoopback(req) || !license.licensed()) return socket.destroy(); return mirror.upgrade(req, socket, head); }
    if (!req.url.startsWith('/ws')) return socket.destroy();
    wssA.handleUpgrade(req, socket, head, (ws) => wssA.emit('connection', ws, req));
  };

  const httpServer = http.createServer((q, s) => handleHttp(q, s, ports).catch((e) => { try { s.writeHead(500); s.end(String(e)); } catch (_) {} }));
  httpServer.on('upgrade', upgrade);
  ports.http = await listen(httpServer, cfg.httpPort);

  const startHttps = async (cert) => {
    if (!cert) return console.warn('[KLM] HTTPS dinonaktifkan (sertifikat gagal dibuat)');
    const httpsServer = https.createServer(cert, (q, s) => handleHttp(q, s, ports).catch(() => {}));
    httpsServer.on('upgrade', upgrade);
    ports.https = await listen(httpsServer, cfg.httpsPort);
  };
  const cert = readCert();
  if (cert) await startHttps(cert);
  else makeCert().then(startHttps).then(() => { if (ports.https) console.log('[KLM] HTTPS :' + ports.https + ' siap'); });
  const tcpServer = net.createServer(handleTcp);
  ports.tcp = await listen(tcpServer, cfg.tcpPort);
  try { ports.mirror = mirror.port = await listen(mirror.server, cfg.mirrorPort || DEFAULTS.mirrorPort); } catch (e) { console.warn('[KLM] port mirroring gagal dibuka:', e.message); }

  console.log(`[KLM] HTTP :${ports.http}  HTTPS :${ports.https}  TCP :${ports.tcp}`);
  for (const ip of localIPs()) console.log(`   Mixer   : http://${ip.address}:${ports.http}/\n   Menu HP : http://${ip.address}:${ports.http}/hp\n   KLMCAM  : ${ports.https ? `https://${ip.address}:${ports.https}` : `http://${ip.address}:${ports.http}`}/cam\n   Remote  : http://${ip.address}:${ports.http}/remote\n   UTC     : http://${ip.address}:${ports.http}/utc${score && score.port() ? `\n   Score   : http://${ip.address}:${score.port()}/  (HP: /hp)` : ''}`);
  return { ports, ips: localIPs() };
}

module.exports = { camhostToken: () => CAMHOST_TOKEN, camhostOn: () => !!camhost(), start, localIPs, loadConfig, saveConfig, configDir, hub, mirror, license, utc: () => utc, score: () => score, obs: () => obs, bootT };

function cleanup() { try { hub.shutdown(); } catch (e) {} try { if (utc) utc.shutdown(); } catch (e) {} try { if (score) score.shutdown(); } catch (e) {} }
process.on('exit', cleanup);
['SIGINT', 'SIGTERM'].forEach((sig) => process.on(sig, () => { cleanup(); process.exit(0); }));

if (require.main === module) {
  start().then(({ ports }) => console.log(`Buka http://127.0.0.1:${ports.http}/ di Chrome/Edge (mode web).`));
}
