'use strict';
const electron = require('electron');
const { contextBridge, ipcRenderer, webUtils } = electron;

const INVOKE = ['camhost:status', 'camhost:set', 'nengine:outs', 'nengine:displays', 'net:get-text', 'doc:ppt2pdf', 'media:remux', 'app:info', 'desktop:sources', 'dialog:open', 'dialog:save', 'dialog:folder', 'file:read-text', 'file:write-text',
  'file:write-binary', 'file:exists', 'file:open-writer', 'file:close-writer', 'file:patch', 'shell:show', 'shell:open', 'server:get', 'server:set',
  'app:relaunch', 'browser:open', 'browser:navigate', 'browser:reload', 'browser:show', 'browser:close',
  'fx:list', 'fx:read', 'fx:save', 'fx:open-folder', 'fx:scan-pc',
  'vst:available', 'vst:create', 'vst:editor', 'vst:bypass', 'vst:get-state', 'vst:set-state', 'vst:params', 'vst:set-param', 'vst:destroy', 'vst:stats',
  'app:boot', 'app:ready', 'sys:health', 'live:auth-list', 'live:yt-connect', 'live:fb-connect', 'live:forget', 'live:prepare', 'live:end', 'live:chat',
  'airplay:start', 'airplay:stop', 'airplay:status', 'airplay:firewall', 'airplay:hotspot', 'sys:open-settings',
  'procaudio:start', 'procaudio:stop', 'procaudio:available',
  'nengine:start', 'nengine:stop', 'nengine:status', 'nengine:screen-rect', 'nengine:download', 'browser:hwnd', 'stinger:prep', 'stinger:drop',
  'update:info', 'update:check', 'update:download', 'update:install', 'tvgw:find', 'tvgw:start', 'tvgw:install', 'tvgw:ensure', 'tvgw:wait'];
const SEND = ['file:write-chunk', 'utc:start', 'utc:stop', 'utc:ack', 'utc:reload', 'utc:full', 'utc:pause', 'utc:resume', 'utc:zc-ready', 'utc:zc-set', 'nengine:cmd', 'nengine:utc', 'nengine:segm', 'nengine:lut', 'nengine:kenc', 'nengine:aud', 'nengine:apcm', 'nengine:raster', 'stinger:play', 'stinger:stop', 'nengine:pcmport'];
const ON = ['utc:frame', 'utc:tk', 'utc:zc', 'vst:event', 'airplay:status', 'procaudio:status', 'update:status', 'nengine:ev', 'nengine:pcm', 'tvgw:step', 'win:state'];

// port audio plugin VST (MessagePort ke broker) diteruskan ke dunia halaman → AudioWorklet
ipcRenderer.on('vst:port', (e, d) => { window.postMessage({ klmVstPort: d && d.id }, '*', e.ports); });
// jalur langsung suara KLM → mixer native: port diteruskan ke AudioWorklet (tidak lewat thread utama tampilan)
ipcRenderer.on('nengine:pcmport', (e) => { window.postMessage({ klmPcmPort: 1 }, '*', e.ports); });

// jalur langsung frame KLMCAM: halaman mengirim MessagePort lewat window.postMessage → diteruskan ke proses utama
window.addEventListener('message', (e) => { if (e.source === window && e.data === 'klm-kport' && e.ports && e.ports[0]) ipcRenderer.postMessage('nengine:kport', null, [e.ports[0]]); });
// tekstur bersama: release() Electron mengembalikan promise yang bisa ditolak ("Shared texture ... not found" saat sudah dilepas)
// → dibungkus supaya tidak jadi galat "Uncaught (in promise)" di konsol
// Electron sendiri kadang melepas tekstur yang sudah dilepas ("Shared texture ... not found") — tidak berbahaya, jangan jadi galat
try { window.addEventListener('unhandledrejection', (e) => { if (/IMPORT_SHARED_TEXTURE_RELEASE|Shared texture with id/.test(String(e && e.reason && (e.reason.message || e.reason)))) e.preventDefault(); }); } catch (e) {}
const safeImp = (imp) => (!imp ? null : { getVideoFrame: () => imp.getVideoFrame(), release: () => { try { const p = imp.release(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (e) {} } });
contextBridge.exposeInMainWorld('klm', {
  isElectron: true,
  invoke: (ch, ...a) => (INVOKE.includes(ch) ? ipcRenderer.invoke(ch, ...a) : Promise.reject(new Error('channel ' + ch))),
  send: (ch, ...a) => { if (SEND.includes(ch)) ipcRenderer.send(ch, ...a); },
  on: (ch, cb) => { if (ON.includes(ch)) ipcRenderer.on(ch, (e, d) => cb(d)); },
  pathOf: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return ''; } },
  // memori halaman ini (KB): heap JS & heap Blink (DOM, kanvas, gambar) — laporan Kesehatan mendeteksi jeda GC besar
  mem: () => { try { const b = process.getBlinkMemoryInfo(), h = process.getHeapStatistics(); return { blink: b.allocated, blinkTot: b.total, js: h.usedHeapSize, jsTot: h.totalHeapSize }; } catch (e) { return null; } },
  // zero-copy grafis UTC: tekstur GPU dari proses utama diterima di sini → callback halaman mendapat objek impor
  // (getVideoFrame / release). Mengembalikan false bila Electron ini belum punya sharedTexture.
  zcReceiver: (cb) => {
    const st = electron.sharedTexture;
    if (!st || typeof st.setSharedTextureReceiver !== 'function' || typeof cb !== 'function') return false;
    try {
      st.setSharedTextureReceiver(async (data, id, meta) => {
        const imp = safeImp(data && data.importedSharedTexture);
        if (!imp) return;
        try { await cb(imp, id, meta); } catch (e) { try { imp.release(); } catch (x) {} }
      });
      return true;
    } catch (e) { return false; }
  }
});
