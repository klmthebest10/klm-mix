/* KLM Studio — kerangka aplikasi desktop bersama (UTC Acara, UTC Score, KLMCAM)
 * Menjalankan server lokal aplikasi, membuka panel kontrol di jendela sendiri, dan menyediakan halaman
 * "Alamat & Sambungan" (URL untuk vMix / OBS / browser lain, QR untuk HP).
 * Dipakai oleh main.js tiap aplikasi:  require('./shell')({ name, id, start: async (ctx) => ({ port, control, links }) })
 */
'use strict';
const { app, BrowserWindow, Menu, shell, dialog, clipboard, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

function localIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      const virt = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|ZeroTier|Tailscale|Hamachi|npcap/i.test(name);
      out.push({ name, address: a.address, virt });
    }
  }
  out.sort((x, y) => (x.virt - y.virt) || (/^192\.168\./.test(y.address) - /^192\.168\./.test(x.address)));
  return out;
}

/** cari port kosong mulai dari `want` */
function freePort(want, host) {
  return new Promise((resolve) => {
    let p = want;
    const tryP = () => {
      const s = http.createServer();
      s.once('error', () => { p++; if (p > want + 40) resolve(0); else tryP(); });
      s.listen(p, host || '0.0.0.0', () => s.close(() => resolve(p)));
    };
    tryP();
  });
}

const esc = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

/** halaman "Alamat & Sambungan" */
function infoHtml(cfg, links) {
  let QR = null;
  try { const ctx = {}; new Function('window', fs.readFileSync(path.join(__dirname, 'qr.js'), 'utf8'))(ctx); QR = ctx.KMQR; } catch (e) {}
  const ips = localIPs();
  const ip = (ips[0] && ips[0].address) || '127.0.0.1';
  const rows = links.map((l) => {
    const local = l.url.replace('{host}', '127.0.0.1');
    const lan = l.url.replace('{host}', ip);
    return `<div class="card"><h3>${esc(l.title)}</h3>${l.hint ? `<p>${l.hint}</p>` : ''}
      <div class="u"><code>${esc(l.lanOnly ? lan : local)}</code><button data-c="${esc(l.lanOnly ? lan : local)}">Salin</button></div>
      ${l.lanOnly ? '' : `<div class="u sub"><span>Dari PC lain di WiFi yang sama:</span><code>${esc(lan)}</code><button data-c="${esc(lan)}">Salin</button></div>`}
      ${l.qr && QR ? `<div class="qr">${QR.svg(lan, { border: 2 })}<span>Pindai dengan kamera HP</span></div>` : ''}</div>`;
  }).join('');
  return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${esc(cfg.name)} — Alamat & Sambungan</title>
<style>body{margin:0;font:14px/1.5 'Segoe UI',system-ui,sans-serif;background:#0f1218;color:#e8ebf2;padding:22px}h1{font-size:20px;margin:0 0 4px}
.lead{color:#9aa3b5;margin:0 0 18px}.card{background:#171b23;border:1px solid #283040;border-radius:12px;padding:14px 16px;margin-bottom:12px}
.card h3{margin:0 0 4px;font-size:15px}.card p{margin:0 0 8px;color:#aab2c3;font-size:13px}.u{display:flex;gap:8px;align-items:center;margin-top:6px;flex-wrap:wrap}
.u.sub span{color:#8790a2;font-size:12px;width:100%}code{flex:1;min-width:0;background:#0b0e13;border:1px solid #283040;border-radius:8px;padding:8px 10px;font:13px Consolas,monospace;color:#7fe0c4;overflow-wrap:anywhere}
button{background:#1f6feb;border:0;color:#fff;border-radius:8px;padding:8px 14px;font-weight:700;cursor:pointer}button:active{opacity:.7}
.qr{display:flex;align-items:center;gap:12px;margin-top:10px}.qr svg{width:150px;height:150px;background:#fff;border-radius:8px}.qr span{color:#9aa3b5}
.ips{color:#8790a2;font-size:12px;margin-top:14px}</style></head><body>
<h1>${esc(cfg.name)} — Alamat & Sambungan</h1><p class="lead">${cfg.lead || ''}</p>${rows}
<div class="ips">IP komputer ini: ${ips.map((x) => esc(x.address) + (x.virt ? ' (virtual)' : '')).join(' · ') || 'tidak ada jaringan'}</div>
<script>document.addEventListener('click',e=>{const b=e.target.closest('button[data-c]');if(!b)return;navigator.clipboard.writeText(b.dataset.c).then(()=>{b.textContent='Tersalin ✓';setTimeout(()=>b.textContent='Salin',1500)})})</script></body></html>`;
}

module.exports = function run(cfg) {
  app.setName(cfg.name);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

  let win = null, info = null, ctx = null;
  const dataDir = path.join(app.getPath('userData'), 'data');
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch (e) {}
  const icon = (() => { try { return nativeImage.createFromPath(path.join(__dirname, 'icon.png')); } catch (e) { return undefined; } })();

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  function openInfo() {
    if (!ctx) return;
    if (info && !info.isDestroyed()) { info.focus(); return; }
    info = new BrowserWindow({ width: 760, height: 720, title: cfg.name + ' — Alamat & Sambungan', icon, backgroundColor: '#0f1218', autoHideMenuBar: true, webPreferences: { contextIsolation: true } });
    info.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(infoHtml(cfg, ctx.links)));
  }

  function menu() {
    const tpl = [
      { label: 'Aplikasi', submenu: [
        { label: 'Alamat untuk vMix / OBS / HP…', accelerator: 'F2', click: openInfo },
        { label: 'Buka panel di browser', click: () => ctx && shell.openExternal(ctx.control) },
        { label: 'Salin alamat ' + (cfg.mainLinkLabel || 'Overlay'), click: () => { if (ctx && ctx.links[0]) clipboard.writeText(ctx.links[0].url.replace('{host}', '127.0.0.1')); } },
        { type: 'separator' },
        { label: 'Buka folder data', click: () => shell.openPath(dataDir) },
        { type: 'separator' },
        { label: 'Muat ulang', accelerator: 'F5', click: () => win && win.reload() },
        { label: 'Layar penuh', accelerator: 'F11', click: () => win && win.setFullScreen(!win.isFullScreen()) },
        { label: 'Alat pengembang', accelerator: 'Ctrl+Shift+I', click: () => win && win.webContents.toggleDevTools() },
        { type: 'separator' },
        { label: 'Keluar', role: 'quit' }
      ] },
      { label: 'Bantuan', submenu: [
        { label: 'Cara memakai di vMix & OBS', click: () => { dialog.showMessageBox(win, { type: 'info', title: cfg.name, message: 'Cara memakai di vMix & OBS', detail: cfg.help || '' }); } },
        { label: 'Tentang ' + cfg.name, click: () => dialog.showMessageBox(win, { type: 'info', title: cfg.name, message: cfg.name + ' ' + app.getVersion(), detail: 'Bagian dari keluarga aplikasi KLM.\nhttps://lynk.id/kholillini' }) }
      ] }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
  }

  app.whenReady().then(async () => {
    try {
      ctx = await cfg.start({ dataDir, localIPs, freePort, appDir: __dirname });
    } catch (e) {
      dialog.showErrorBox(cfg.name, 'Server aplikasi gagal berjalan:\n' + (e && e.stack || e));
      app.quit(); return;
    }
    menu();
    win = new BrowserWindow({
      width: cfg.width || 1400, height: cfg.height || 880, minWidth: 900, minHeight: 600, title: cfg.name, icon,
      backgroundColor: cfg.bg || '#0b0d12', show: false, autoHideMenuBar: false,
      webPreferences: { contextIsolation: true, backgroundThrottling: false }
    });
    win.once('ready-to-show', () => { win.maximize(); win.show(); });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\/(127\.0\.0\.1|localhost|[a-z0-9-]+\.localhost)(:\d+)?\//i.test(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 1280, height: 760, icon, backgroundColor: '#000', autoHideMenuBar: true } };
      }
      shell.openExternal(url); return { action: 'deny' };
    });
    win.loadURL(ctx.control);
    win.on('page-title-updated', (e) => { e.preventDefault(); win.setTitle(cfg.name); });
    win.on('closed', () => { win = null; app.quit(); });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { try { ctx && ctx.shutdown && ctx.shutdown(); } catch (e) {} });
};
module.exports.localIPs = localIPs;
module.exports.freePort = freePort;
