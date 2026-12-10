'use strict';
// KLM N6: preload jendela proses kamera terpisah (camhost) — hanya saluran yang dibutuhkannya
const { contextBridge, ipcRenderer } = require('electron');
// jalur langsung frame KLMCAM: pekerja → MessagePort → proses utama → mesin native (sama dengan tampilan KLM)
window.addEventListener('message', (e) => { if (e.source === window && e.data === 'klm-kport' && e.ports && e.ports[0]) ipcRenderer.postMessage('nengine:kport', null, [e.ports[0]]); });
contextBridge.exposeInMainWorld('klmh', {
  pcm: (id, buf) => ipcRenderer.send('camhost:pcm', id, buf),
  cmd: (line) => ipcRenderer.send('camhost:cmd', line),
  onMm: (fn) => ipcRenderer.on('camhost:mm', (e, id, pcm) => fn(id, pcm))
});
