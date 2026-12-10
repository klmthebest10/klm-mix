'use strict';
// KLM N6 — proses kamera terpisah. Jendela tersembunyi (proses renderer sendiri) yang memegang koneksi WebRTC KLMCAM & KLM Call:
// gambar HP diteruskan langsung ke mesin video native (pekerja KLMCAM → MessagePort → proses utama), suaranya ke mixer audio mesin
// (apcm) + salinannya ke tampilan KLM (strip mixer, meter). Tampilan KLM dimuat ulang / crash → koneksi HP & gambar di Program tetap jalan.
const path = require('path');
const { BrowserWindow, ipcMain } = require('electron');

function setup({ server, nEngine, mainWin, port, log }) {
  let win = null, want = false, restarts = [], startedAt = 0;
  const st = { state: 'off', err: '', pcm: 0, crashes: 0 };
  function create() {
    if (win && !win.isDestroyed()) return;
    st.state = 'starting'; startedAt = Date.now();
    win = new BrowserWindow({
      show: false, width: 320, height: 240, skipTaskbar: true, focusable: false, paintWhenInitiallyHidden: false,
      webPreferences: { preload: path.join(__dirname, 'camhost-preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' }
    });
    const w = win;
    w.webContents.on('render-process-gone', (e, d) => {
      st.crashes++; st.state = 'crash'; st.err = d && d.reason; log('[camhost] proses kamera berhenti: ' + (d && d.reason));
      try { w.destroy(); } catch (x) {}
      if (win === w) win = null;
      if (!want) return;
      const now = Date.now(); restarts = restarts.filter((t) => now - t < 120000); restarts.push(now);
      if (restarts.length > 4) { st.state = 'error'; st.err = 'berhenti berulang kali — KLMCAM kembali ditangani tampilan KLM'; return; }
      setTimeout(() => { if (want) create(); }, 800);
    });
    w.webContents.on('did-finish-load', () => { st.state = 'on'; });
    w.webContents.on('console-message', (e, level, msg) => { if (level >= 2 && !/Electron Security Warning/.test(String(msg))) log('[camhost] ' + msg); });
    w.loadURL('http://127.0.0.1:' + port() + '/src/camhost.html#t=' + server.camhostToken()).catch((e) => { st.state = 'error'; st.err = e.message; });
  }
  function start() { want = true; create(); return status(); }
  function stop() { want = false; st.state = 'off'; if (win && !win.isDestroyed()) { try { win.destroy(); } catch (e) {} } win = null; return status(); }
  function status() { return Object.assign({}, st, { on: !!(win && !win.isDestroyed()), connected: server.camhostOn(), up: startedAt ? Date.now() - startedAt : 0 }); }

  // suara HP (PCM s16le 48 kHz stereo) → mixer audio mesin + salinan ke tampilan KLM (strip input, meter, mix-minus Call)
  ipcMain.on('camhost:pcm', (e, id, data) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || !/^H\w{1,40}$/.test(String(id || ''))) return;
    const b = Buffer.isBuffer(data) ? data : data instanceof ArrayBuffer ? Buffer.from(data) : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null;
    if (!b || !b.length || b.length > 256 * 1024) return;
    st.pcm++;
    if (nEngine.apcm) nEngine.apcm(id, b);
    const m = mainWin(); if (m && !m.isDestroyed()) m.webContents.send('nengine:pcm', { id, rate: 48000, ch: 2, pcm: b });
  });
  // perintah mesin dari camhost (hanya mematikan dekoder KLMCAM miliknya)
  ipcMain.on('camhost:cmd', (e, line) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
    if (typeof line === 'string' && /^kdecoff k\w{1,40}$/.test(line) && nEngine.write) nEngine.write(line);
  });
  // mix-minus tamu KLM Call dihitung mesin (Master tanpa suara tamu itu) → langsung ke proses kamera, tidak lewat tampilan
  if (nEngine.onMm) nEngine.onMm((id, pcm) => { if (win && !win.isDestroyed()) win.webContents.send('camhost:mm', id, pcm); });
  ipcMain.handle('camhost:status', () => status());
  ipcMain.handle('camhost:set', (e, on) => (on ? start() : stop()));
  return { start, stop, status, destroy: () => { want = false; if (win && !win.isDestroyed()) try { win.destroy(); } catch (e) {} win = null; } };
}

module.exports = { setup };
