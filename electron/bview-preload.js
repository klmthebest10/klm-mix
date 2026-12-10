'use strict';
// Jembatan jendela "lihat & klik" untuk Web Browser offscreen (mesin video native): frame halaman diterima sebagai tekstur GPU
// bersama dari proses utama, input mouse/keyboard dikirim balik ke halaman offscreen.
const electron = require('electron');
const { contextBridge, ipcRenderer } = electron;
// tekstur bersama: release() Electron mengembalikan promise yang bisa ditolak ("Shared texture ... not found" saat sudah dilepas)
// → dibungkus supaya tidak jadi galat "Uncaught (in promise)" di konsol
// Electron sendiri kadang melepas tekstur yang sudah dilepas ("Shared texture ... not found") — tidak berbahaya, jangan jadi galat
try { window.addEventListener('unhandledrejection', (e) => { if (/IMPORT_SHARED_TEXTURE_RELEASE|Shared texture with id/.test(String(e && e.reason && (e.reason.message || e.reason)))) e.preventDefault(); }); } catch (e) {}
const safeImp = (imp) => (!imp ? null : { getVideoFrame: () => imp.getVideoFrame(), release: () => { try { const p = imp.release(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (e) {} } });
contextBridge.exposeInMainWorld('klmView', {
  onFrame: (cb) => {
    const st = electron.sharedTexture;
    if (!st || typeof st.setSharedTextureReceiver !== 'function') return false;
    st.setSharedTextureReceiver(async (data, id, meta) => {
      const imp = safeImp(data && data.importedSharedTexture); if (!imp) return;
      try { await cb(imp, meta || {}); } catch (e) { try { imp.release(); } catch (x) {} }
    });
    return true;
  },
  onInfo: (cb) => ipcRenderer.on('bview:info', (e, d) => cb(d)),
  input: (ev) => ipcRenderer.send('bview:input', ev),
  nav: (cmd, url) => ipcRenderer.send('bview:nav', cmd, url || '')
});
