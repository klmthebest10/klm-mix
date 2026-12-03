'use strict';
const path = require('path');
const { start } = require('./server');

require('./shell')({
  name: 'UTC Acara',
  bg: '#0b0d12',
  mainLinkLabel: 'Overlay',
  lead: 'Masukkan alamat <b>Overlay</b> ke vMix (Add Input → Web Browser, 1920×1080) atau OBS (Sources → Browser, 1920×1080). Latar overlay sudah transparan.',
  help: 'vMix: Add Input → Web Browser → tempel alamat Overlay (menu Aplikasi → Salin alamat Overlay), ukuran 1920×1080. Taruh input ini di Overlay 1–4 atau sebagai layer.\n\nOBS: Sources → + → Browser → tempel alamat Overlay, Width 1920, Height 1080. Centang "Refresh browser when scene becomes active" bila perlu.\n\nSwitcher di panel (vMix / OBS) bisa memindahkan kamera langsung dari UTC Acara: atur di menu Switcher di panel.\n\nHP: buka aplikasi UTC Acara (APK) atau browser HP ke alamat panel LAN (menu Aplikasi → Alamat).',
  async start(ctx) {
    const r = await start({ dataDir: ctx.dataDir, port: 8630 });
    return {
      port: r.port,
      control: 'http://127.0.0.1:' + r.port + '/utc',
      links: [
        { title: 'Overlay grafis (vMix / OBS)', url: 'http://{host}:' + r.port + '/utc/overlay', hint: 'Ukuran 1920×1080, latar transparan. vMix: Add Input → Web Browser. OBS: Browser Source.' },
        { title: 'Panel kontrol dari HP / tablet', url: 'http://{host}:' + r.port + '/utc', lanOnly: true, qr: true, hint: 'HP harus satu WiFi dengan komputer ini. Atau pakai aplikasi UTC Acara untuk Android.' }
      ],
      shutdown: r.shutdown
    };
  }
});
