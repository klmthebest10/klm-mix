/* KLM — pengaturan proxy jaringan agar KLM tidak menunggu "deteksi proxy otomatis" Windows saat dibuka.

   Masalah: Chromium (di dalam Electron) memakai pengaturan proxy Windows. Bila "Automatically detect settings" (WPAD)
   atau alamat skrip proxy (PAC) menunjuk ke server yang tidak menjawab, SEMUA permintaan — termasuk ke KLM sendiri di
   127.0.0.1 — ditahan sampai pencarian proxy itu habis waktu (±21 detik di Windows). Akibatnya KLM terasa lama sekali
   dibuka dan grafis UTC ikut terlambat muncul.

   Solusi: KLM membaca pengaturan proxy Windows sendiri (registry, ±50 ms) lalu memasangnya tanpa tahap "menunggu":
   - tanpa proxy / hanya deteksi otomatis → koneksi langsung (seperti hasil akhir Chromium bila WPAD gagal)
   - proxy manual → dipakai apa adanya, alamat lokal & jaringan lokal (127.x, *.localhost, 192.168.x, 10.x, …) langsung
   - skrip PAC (alamat skrip, atau WPAD lewat DNS) diunduh di latar belakang lalu dipasang sebagai PAC KLM yang
     menjawab alamat lokal langsung dan selebihnya mengikuti skrip itu → internet tetap lewat proxy kantor bila ada.
   Hanya Windows. KLM_SYSTEM_PROXY=1 mematikan (memakai cara bawaan Chromium). */
'use strict';
const { execFile } = require('child_process');
const path = require('path');

const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

function regQuery(args, timeout) {
  return new Promise((res) => {
    const sysRoot = process.env.SystemRoot || 'C:\\Windows';
    try {
      execFile(path.join(sysRoot, 'System32', 'reg.exe'), args, { encoding: 'utf8', timeout: timeout || 3000, windowsHide: true }, (err, out) => res(err ? '' : String(out || '')));
    } catch (e) { res(''); }
  });
}

/** baca pengaturan proxy pengguna Windows (Internet Settings) */
async function readWindows() {
  const [main, conn] = await Promise.all([
    regQuery(['query', REG_KEY]),
    regQuery(['query', REG_KEY + '\\Connections', '/v', 'DefaultConnectionSettings'])
  ]);
  const val = (name) => { const m = main.match(new RegExp('^\\s*' + name + '\\s+REG_\\w+\\s+(.*)$', 'im')); return m ? m[1].trim() : ''; };
  const cfg = {
    read: !!main,
    manual: /^0x0*1$/i.test(val('ProxyEnable')) ? val('ProxyServer') : '',
    override: val('ProxyOverride'),
    pacUrl: val('AutoConfigURL'),
    autoDetect: false
  };
  // DefaultConnectionSettings: byte ke-8 = bendera (0x08 = deteksi otomatis)
  const m = conn.match(/DefaultConnectionSettings\s+REG_BINARY\s+([0-9A-F]+)/i);
  if (m && m[1].length >= 18) cfg.autoDetect = !!(parseInt(m[1].slice(16, 18), 16) & 0x08);
  return cfg;
}

/** "h:p" atau "http=h:p;https=h2:p2;socks=h3:p3" → potongan PAC per skema */
function manualToPac(server) {
  const s = String(server || '').trim(); if (!s) return '';
  const q = (x) => JSON.stringify(x);
  if (!s.includes('=')) return 'return ' + q('PROXY ' + s.replace(/^https?:\/\//i, '') + '; DIRECT') + ';';
  const map = {};
  for (const part of s.split(';')) { const [k, v] = part.split('='); if (k && v) map[k.trim().toLowerCase()] = v.trim().replace(/^https?:\/\//i, ''); }
  const by = (scheme) => (map[scheme] ? 'PROXY ' + map[scheme] + '; DIRECT' : map.socks ? 'SOCKS ' + map.socks + '; DIRECT' : 'DIRECT');
  return 'var sc = url.slice(0, url.indexOf(":")).toLowerCase();' +
    'if (sc === "https" || sc === "wss") return ' + q(by('https')) + ';' +
    'if (sc === "ftp") return ' + q(by('ftp')) + ';' +
    'return ' + q(by('http')) + ';';
}

/** daftar pengecualian Windows ("<local>;*.contoh.com;192.168.*") → PAC */
function overrideToPac(list) {
  const items = String(list || '').split(';').map((x) => x.trim()).filter(Boolean);
  if (!items.length) return '';
  return items.map((x) => (x.toLowerCase() === '<local>' ? 'if (isPlainHostName(host)) return "DIRECT";' : 'if (shExpMatch(host, ' + JSON.stringify(x.toLowerCase()) + ')) return "DIRECT";')).join('');
}

/** susun skrip PAC KLM. sysPac = isi skrip PAC sistem (bila sudah diunduh) */
function buildPac(cfg, sysPac) {
  const local =
    'var h = String(host || "").toLowerCase().replace(/^\\[|\\]$/g, "");' +
    'if (h === "localhost" || /\\.localhost$/.test(h) || /^127\\./.test(h) || h === "::1" || h === "0.0.0.0") return "DIRECT";' +
    'if (/^(10\\.|192\\.168\\.|169\\.254\\.|172\\.(1[6-9]|2\\d|3[01])\\.)/.test(h) || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)) return "DIRECT";';
  let rest = 'return "DIRECT";';
  let pre = '';
  if (cfg && cfg.manual) rest = overrideToPac(cfg.override) + manualToPac(cfg.manual);
  else if (sysPac) {
    // skrip PAC sistem dibungkus agar namanya tidak bentrok; fungsi bantu PAC (isInNet, dnsResolve, …) tetap global
    pre = 'var __klmSysPac = (function () {\n' + sysPac + '\n;return typeof FindProxyForURL === "function" ? FindProxyForURL : null; })();\n';
    rest = 'if (__klmSysPac) { try { return __klmSysPac(url, host); } catch (e) {} } return "DIRECT";';
  }
  return pre + 'function FindProxyForURL(url, host) {' + local + rest + '}';
}
const pacUrl = (src) => 'data:application/x-ns-proxy-autoconfig;base64,' + Buffer.from(src, 'utf8').toString('base64');

async function fetchText(url, ms) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms || 5000);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) return ''; const s = await r.text(); return /FindProxyForURL/.test(s) && s.length < 2e6 ? s : ''; } catch (e) { return ''; } finally { clearTimeout(t); }
}

/**
 * pasang di semua sesi Electron. Mengembalikan janji yang selesai setelah PAC awal terpasang (cepat, tanpa jaringan).
 * log(msg) untuk catatan diagnosa.
 */
function setup({ app, session, log }) {
  const L = typeof log === 'function' ? log : () => {};
  const info = { mode: 'system', why: '', cfg: null, sysPac: false };
  if (process.platform !== 'win32' || process.env.KLM_SYSTEM_PROXY) { info.why = process.platform !== 'win32' ? 'bukan Windows' : 'KLM_SYSTEM_PROXY'; return { ready: Promise.resolve(info), info }; }
  const sessions = new Set();
  // tanpa proxy / deteksi otomatis tanpa hasil → "direct" (tanpa evaluasi skrip per permintaan);
  // proxy manual → server tetap + pengecualian lokal; skrip PAC sistem → PAC KLM (lokal langsung + skrip sistem)
  const LOCAL_BYPASS = '<local>;localhost;*.localhost;127.0.0.0/8;[::1];10.0.0.0/8;172.16.0.0/12;192.168.0.0/16;169.254.0.0/16';
  let current = { mode: 'direct' };
  const applyTo = (s) => s.setProxy(current).catch((e) => L('proxy: gagal dipasang (' + e.message + ')'));
  const applyAll = () => Promise.all([...sessions].map(applyTo));
  const cfgP = readWindows().catch(() => ({ read: false }));
  const ready = (async () => {
    await app.whenReady();
    const cfg = await cfgP; info.cfg = cfg;
    if (cfg.manual) current = { mode: 'fixed_servers', proxyRules: cfg.manual, proxyBypassRules: LOCAL_BYPASS + (cfg.override ? ';' + cfg.override : '') };
    info.mode = current.mode;
    sessions.add(session.defaultSession);
    app.on('session-created', (s) => { sessions.add(s); applyTo(s); });
    await applyAll();
    info.why = cfg.manual ? 'proxy manual ' + cfg.manual : cfg.pacUrl ? 'skrip proxy ' + cfg.pacUrl : cfg.autoDetect ? 'deteksi otomatis' : (cfg.read ? 'tanpa proxy' : 'pengaturan tidak terbaca');
    // skrip PAC sistem diunduh di latar belakang (tidak menahan pembukaan); WPAD hanya lewat DNS (http://wpad/wpad.dat)
    if (!cfg.manual && (cfg.pacUrl || cfg.autoDetect)) {
      (async () => {
        const t0 = Date.now();
        let txt = cfg.pacUrl && /^https?:/i.test(cfg.pacUrl) ? await fetchText(cfg.pacUrl, 8000) : '';
        if (!txt && cfg.autoDetect) txt = await fetchText('http://wpad/wpad.dat', 4000);
        if (txt) { current = { mode: 'pac_script', pacScript: pacUrl(buildPac(cfg, txt)) }; info.mode = current.mode; info.sysPac = true; await applyAll(); L('proxy: skrip PAC sistem dipakai (' + (Date.now() - t0) + ' ms)'); }
        else L('proxy: ' + info.why + ' — skrip proxy tidak tersedia (' + (Date.now() - t0) + ' ms), koneksi internet langsung');
      })();
    }
    return info;
  })();
  return { ready, info };
}

module.exports = { setup, buildPac, manualToPac, overrideToPac, readWindows };
