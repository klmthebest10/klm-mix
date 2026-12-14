# KLM — Kinetic Live Mixer

Studio produksi live all‑in‑one — switcher, transisi, overlay, title **UTC KLM Acara**, kamera HP **KLMCAM**, mixer audio, rekam, streaming multi‑platform, instant replay, playlist, multiview, dan **KLM API**. Berjalan **100% offline** di jaringan lokal.

- **PC Windows (.exe)** — aplikasi utama (mixer). Tidak perlu Node.js.
- **HP Android (.apk)** — KLMCAM (kamera wireless), Remote Switcher, Title & Audio.

---

## Struktur proyek

```
klm-mix/
├── electron/                 # proses utama Windows (.exe)
│   ├── main.js               # jendela, dialog file, capture layar, output monitor-2, browser input
│   ├── preload.js            # jembatan aman renderer ↔ main
│   ├── server.js             # server lokal: HTTP/HTTPS/WebSocket/TCP + KLM API
│   ├── hub.js                # media hub: input stream (RTMP/SRT/RTSP/HLS/NDI), streaming keluar, deteksi GPU encoder
│   ├── ffmpeg-args.js        # perintah ffmpeg streaming (RTMP/RTMPS/SRT, multi-tujuan)
│   ├── ptz.js                # kontrol PTZ: VISCA over IP (Sony/PTZOptics/umum) & HTTP-CGI
│   ├── utc.js                # server UTC KLM Acara (API sama persis dgn versi 9.0, preset/logo/video, impor data lama)
│   ├── utc-switch.js         # switcher panel UTC: KLM (bawaan) / OBS (websocket v5) / vMix
│   ├── utc-osr.js            # render overlay UTC asli offscreen BERLAPIS (Acara, running text, logo, scoreboard)
│   ├── osr-preload.js        # jembatan halaman overlay offscreen → mixer (running text native)
│   ├── score.js              # server UTC KLM Scoreboard (port 7171, API & alamat sama dengan aplikasi aslinya)
│   ├── live.js / live-api.js # akun live: YouTube (OAuth) & Facebook (Graph) — judul, deskripsi, thumbnail
│   ├── vst.js                # manajer host VST: IPC, MessagePort AudioWorklet ↔ broker
│   ├── vst-broker.js         # broker host VST (utilityProcess): 1 proses klm-vsthost per plugin
│   ├── gencert.js            # sertifikat HTTPS lokal (proses terpisah)
│   ├── health.js             # data Monitor Kesehatan (CPU/memori/GPU/disk) untuk renderer
│   ├── proxy.js              # proxy Windows dibaca sendiri: halaman lokal tidak menunggu deteksi proxy otomatis
│   └── ndi-worker.js         # NDI in/out (proses terpisah, butuh NDI Runtime gratis)
├── src/                      # aplikasi mixer (UI + mesin)
│   ├── index.html            # tampilan utama
│   ├── output.html           # jendela output eksternal / multiview
│   ├── css/app.css
│   ├── vendor/qr.js          # generator QR offline
│   ├── utc/                  # UTC KLM Acara 9.0 asli (panel kontrol, overlay, 12 font offline, ikon)
│   ├── score/                # UTC KLM Scoreboard asli (panel, overlay, arena, turnamen, HP, 33 font offline)
│   └── js/
│       ├── core.js           # state, pengaturan, utilitas
│       ├── engine.js         # render Preview/Program, transisi, overlay 1-4, FTB, layer, multiview
│       ├── effects.js        # GPU: koreksi warna, LUT 3D, ketajaman, eksposur/WB, chroma key, luma key
│       ├── lut.js            # LUT profesional: 20 preset prosedural + impor .cube
│       ├── inputs.js         # semua jenis input
│       ├── audiofx.js        # rak efek & plugin audio (18 efek, preset, plugin eksternal)
│       ├── layout.js         # penyusun tata letak visual (layer/multiview) & Virtual Set multi kamera + template
│       ├── live.js           # tab Live: akun YouTube/Facebook/TikTok/Instagram, live bersamaan
│       ├── vst.js            # plugin VST3/VST2 asli di rak efek (AudioWorklet berlatensi tetap, editor, state)
│       ├── utc.js            # UTC KLM Acara menyatu: lapisan UTC ON AIR (WebGL), input UTC, audio opening/closing
│       ├── titles.js         # Title Cepat kanvas (16 template, 8 tema)
│       ├── audio.js          # mixer audio (EQ, kompresor, gate, delay, bus M/A/B, solo, auto)
│       ├── record.js         # rekam, streaming, MultiCorder, snapshot
│       ├── replay.js         # instant replay + playlist
│       ├── link.js           # KLMCAM WebRTC, tally, remote HP
│       ├── api.js            # fungsi KLM API (+ UTC*, SRT)
│       ├── ptz.js            # panel PTZ fisik + PTZ virtual
│       ├── script.js         # skrip JavaScript, trigger per input, shortcut kustom
│       ├── designer.js       # Title Designer (desain title bebas) + impor CSV
│       ├── perf.js           # mode performa Hemat / Seimbang / Kualitas
│       ├── ui.js · dialogs.js · dock.js · app.js
├── web/                      # halaman HP (dipakai APK & browser HP)
│   ├── index.html            # menu HP (isi IP PC)
│   ├── camera.html/.js       # KLMCAM
│   ├── remote.html/.js       # Remote switcher, overlay, title, audio, replay (mode hemat data)
│   ├── call.html/.js         # KLM Call: tamu/narasumber jarak jauh
│   ├── utc.html              # panel lengkap UTC KLM Acara di APK
│   ├── icons.js              # set ikon SVG bersama (PC & HP)
│   ├── jakarta.woff          # font antarmuka (offline)
│   └── common.js · phone.css · manifest.json
├── native/vsthost/           # host plugin VST asli (C++, VST 3 SDK lisensi MIT) → klm-vsthost.exe
│   ├── src/                  # main.cpp (protokol, jendela editor), vst3.cpp, vst2.cpp
│   └── test/                 # plugin uji KLM Test Gain + uji protokol
├── mobile/                   # pembungkus Android (Capacitor) → .apk
├── build/                    # ikon & skrip installer (aturan firewall otomatis)
└── .github/workflows/        # build otomatis .exe & .apk di GitHub
```

---

## Cara mendapatkan file .exe dan .apk

File dibangun otomatis oleh **GitHub Actions** (gratis):

1. Buat repo baru di GitHub (mis. `klm-mix`), lalu unggah **seluruh isi folder ini** (termasuk folder `.github`).
2. Buka tab **Actions** → tunggu dua workflow selesai (±5–10 menit):
   - **Build Windows (.exe)** → artifact `KLM-Windows` berisi
     - `KLM-Setup-1.14.2.exe` (installer, otomatis membuka firewall untuk HP)
     - `KLM-Portable-1.14.2.exe` (tanpa instal)
   - **Build Android (.apk)** → artifact `KLM-Android` berisi `KLM-HP.apk`
3. Untuk rilis resmi: buat tag `v1.14.2` → file otomatis muncul di halaman **Releases**.

> Versi portable: saat pertama dibuka, Windows menanyakan izin jaringan → pilih **Allow / Izinkan** (centang Private & Public) agar HP bisa terhubung.

### Uji cepat tanpa build (mode web)
```bash
npm install
npm run web        # buka http://127.0.0.1:8620 di Chrome/Edge
```
Mode web mendukung semua fitur kecuali streaming RTMP, input Web Browser, dan simpan langsung ke folder (rekaman diunduh).

---

## Menghubungkan HP

PC dan HP harus di **Wi‑Fi/LAN yang sama** (tidak perlu internet).

| Cara | Langkah |
|---|---|
| **Aplikasi APK** (disarankan) | Instal `KLM-HP.apk` → isi IP PC (lihat menu **📱 HP & Jaringan** di PC) → pilih Kamera / Remote / Title / Audio |
| **Browser HP** | Scan QR di PC, atau buka `http://IP-PC:8620/hp`. Kamera via browser memakai `https://IP-PC:8621/cam` (terima peringatan sertifikat) |

**KLMCAM:** pilih slot yang sama dengan input KLMCAM di PC (atau biarkan otomatis — input dibuat saat HP terhubung). Tally merah/hijau tampil di layar HP. Dari PC bisa atur zoom, senter, ganti kamera, fokus, kualitas (720p/1080p, 30/60fps) & bitrate.

Tips latensi rendah: Wi‑Fi 5 GHz, HP dekat router, kualitas 720p60 atau 1080p30, colok charger. Bila suara HP sedikit telat, atur **Delay** audio di ⚙ → Audio.

---

## Fitur

### Switcher & output
- Preview / Program, **Cut**, **Quick Play**, **4 tombol transisi** (efek & durasi bisa diatur), **T‑Bar** manual
- 17 transisi: Fade, Merge, Wipe, Wipe↑, Slide, Slide↑, Fly, Zoom, Cross Zoom, Iris, Barn Door, Cube, Dip hitam/putih, Blur, **Stinger 1 & 2** (WebM transparan + titik cut)
- **Overlay 1–4** dengan efek masuk/keluar (Fade, Slide, Zoom, Wipe, Cut)
- **Fade To Black**
- **Layer / MultiView**: hingga 10 layer per input (PiP, side‑by‑side, bingkai berwarna)
- Posisi, zoom, rotasi, crop, mode Fit/Fill/Stretch, preset PiP
- **Koreksi warna** (kecerahan, kontras, saturasi, hue, gamma) & **Chroma Key / Luma Key** di GPU (ambil warna dengan klik)
- **Virtual Set** (4 latar studio) + kamera green screen
- Resolusi 720p / 1080p / 1440p / 4K / **vertikal 9:16** / persegi; 24–60 fps
- **Output eksternal** ke monitor/proyektor ke‑2 (layar penuh) & **Multiview** (preview + program + 8 input + jam + status REC/LIVE)

### Jenis input
Video (MP4/MOV/MKV/WebM), Gambar/GIF, **Daftar Putar** (video+foto), Kamera/capture card (hingga 4K), **KLMCAM** (HP), **Stream Masuk** (terima RTMP/SRT dari OBS/HP/encoder, tarik RTSP CCTV/kamera IP, HLS, UDP, **NDI**), **KLM Call** (tamu jarak jauh), Tangkap Layar/Jendela (+audio sistem), **Grafis UTC KLM Acara**, Title Cepat (kanvas), Mic/Audio device, File Audio, Warna/Gradien, Color Bars + tone, **Web Browser**, Virtual Set, Instant Replay, Video dari URL.

### Fitur pro tambahan
- **NDI** masuk & keluar (butuh NDI Tools/Runtime gratis) — sekaligus **Virtual Camera** untuk Zoom/Meet/Teams lewat aplikasi *NDI Webcam*
- **Stream masuk** RTMP/SRT listener (port 1935 / 9000), RTSP, HLS, UDP — mode *Copy* tanpa encode ulang (sangat ringan), latensi bisa diatur 0.3–2.5 dtk
- **KLM Call**: tamu bergabung lewat link, melihat *return feed* program dan mendengar audio **mix-minus** (tanpa gema suaranya sendiri), tally ON AIR
- **PTZ**: kontrol kamera PTZ fisik (VISCA over IP Sony 52381, VISCA TCP/UDP PTZOptics & umum, HTTP-CGI) — joystick, zoom, fokus, 8 preset; plus **PTZ Virtual** (pan/zoom halus otomatis dari 1 kamera)
- **Title Designer** (pengganti GT Designer): teks, kotak, lingkaran, garis, gambar; gradien, bayangan, outline; animasi per elemen + jeda; field bernama untuk SetText; pustaka template sendiri; **impor CSV** untuk daftar nama
- **Skrip JavaScript** (pengganti VB.NET): `API.Function("Cut")`, `Sleep()`, `Input()`, jalankan dari tombol/shortcut/trigger/Stream Deck
- **Trigger** per input (saat masuk/keluar Program, saat video selesai, saat masuk Preview) dan **shortcut kustom** untuk semua 206 fungsi
- **Plugin VST3 & VST2 asli** di rak efek input maupun Master (lihat *Baru di v1.8*), plus **efek audio bawaan**: high-pass filter, reverb, **auto-ducking** (musik turun saat mic bicara), **limiter master**, output Bus A/B ke perangkat audio lain

### Baru di v1.22.0-beta.19 — SRT Layar TV tidak menyala sendiri
- SRT ke Layar TV Masjid tidak lagi menyala otomatis saat KLM dibuka; tekan **📺 Sambungkan ke Layar TV Masjid** bila ingin tayang di TV. Pengaturan lama (beta.15–18) dimatikan sekali secara otomatis; pilihan "Mulai SRT otomatis" di Pengaturan → SRT / TV tetap bisa dicentang sendiri.

### Baru di v1.22.0-beta.18 — Suara jernih (perbaikan suara rusak di live)
- Koreksi jam: jam sumber suara (tampilan KLM, kartu suara mic, HP) tidak pernah persis sama dengan jam mixer native. Dulu selisihnya membuat antrean habis (celah sunyi + menunggu penyangga) atau menumpuk (data dibuang mendadak) → suara putus-putus/loncat, dan beta.17 memperparahnya. Kini kecepatan baca disesuaikan halus (maks ±0,3 %, tak terdengar) — tanpa celah, tanpa membuang data.
- Jeda antar kata / gate mic menutup tidak lagi memutus pengiriman suara bus KLM ke mesin (dulu awal kata terpotong).
- Ruang kepala −6 dB untuk suara bus KLM: suara keras tidak lagi terpotong keras di 16-bit (pecah); puncaknya ditangani limiter Master.
- Limiter Master pulih lebih halus (±200 ms, dulu ±70 ms yang terdengar pecah/bergetar).

### Baru di v1.22.0-beta.17 — Suara tidak tersendat lagi
- Suara yang diputar lewat tampilan KLM (file audio, video bersuara elemen, dll.) kini dikirim LANGSUNG dari thread audio ke mesin native lewat jalur khusus (MessagePort), tidak lagi menunggu thread utama tampilan. Dulu setiap tampilan macet 100–350 ms (membuka panel/tab, menggambar ulang) suara ikut putus.
- Penyangga jitter mixer native kini adaptif: mulai 30 ms, naik sendiri sampai 160 ms bila sumber datang tersendat, turun lagi saat lancar; ujung potongan dipudarkan (tanpa klik) dan kelebihan data tidak lagi dibuang mendadak.

### Baru di v1.22.0-beta.16 — SRT ke Layar TV Masjid tersambung
- Perbaikan: Stream ID (dan passphrase) SRT tidak pernah sampai ke gateway — gateway menerima Stream ID kosong lalu menolak sambungan ("Ditolak gateway", hanya "menyambung ulang"). Kini ditulis di alamat SRT seperti vMix (`srt://127.0.0.1:8890?...&streamid=publish:vmix`).
- Berlaku juga untuk tujuan Streaming SRT dengan stream key dan untuk passphrase enkripsi.

### Baru di v1.22.0-beta.15 — Layar TV Masjid sama seperti vMix
- Tombol **📺 Sambungkan ke Layar TV Masjid** kini memasang gateway dengan pemasang yang sama dengan vMix, lalu KLM mengirim Program persis seperti vMix: SRT caller 127.0.0.1:8890, Stream ID `publish:vmix`, encoder H.264 GPU mesin native, keyframe tiap 1 detik. Gateway meneruskan ke semua TV tanpa encode ulang.
- SRT ke gateway menyala sendiri setiap KLM dibuka; gateway menyala sendiri saat KLM terbuka (pengawas gateway).
- Dulu gateway menarik Program dari KLM lewat WebRTC (dua encode terus-menerus di KLM, berat & patah-patah) — kini dimatikan; masih bisa dinyalakan manual di Pengaturan → SRT / TV.
- Pengaturan GOP SRT yang tidak pernah dipakai dihapus; pilihan latensi 20 ms untuk gateway di PC yang sama.

### Baru di v1.22.0-beta.14 — Tampilan input mulus seperti KLM PRO
- Preview, Program, dan thumbnail di daftar input kini disusun mesin native lalu digambar **di dalam halaman KLM** (cara yang sama dengan KLM PRO), bukan lagi jendela native yang melayang di atas KLM.
- Hasilnya: tidak ada bayang-bayang yang tertinggal saat daftar input digulir atau jendela digeser, dan tidak ada kedip saat menu/dialog dibuka di atas monitor.
- Thumbnail: input yang tayang/bergerak ±15 fps, input diam ±3 fps, paling banyak 2 kartu digambar per frame — ringan walau inputnya banyak.
- Bila mesin sesaat tersendat, tampilan tidak bolak-balik (penyebab kedip). Telestrator tetap memakai cara lama.
- Cara lama masih bisa dipakai lewat pengaturan `nativeInPage = false`.

### Baru di v1.22.0-beta.13 — Kembali stabil (dasar beta.8)
- Seluruh perubahan "tahap native" (beta.9–beta.12) ditarik: aplikasi kembali memakai dasar beta.8 yang ringan dan semua fiturnya normal. Pekerjaan native disimpan di cabang `native-tahap` dan akan dibangun ulang terpisah, dirilis hanya setelah tiap bagian terbukti.
- Tetap dipertahankan: Loudness (LUFS) di Pengaturan → Audio; Bus A / Bus B hanya tampil di mixer bila diaktifkan.
- Kode mati kecil dibersihkan.

### Baru di v1.22.0-beta.8 — Perbaikan input video beku
Versi uji (beta, PC):
- **Input video tidak beku lagi.** Di beta.6, video yang suaranya dikerjakan mesin native ikut "ditangkap" mixer audio tampilan KLM. Kalau mixer audio tampilan sedang tertahan (misalnya perangkat suara monitor bermasalah), video berhenti maju dan gambar beku. Sekarang video seperti ini tidak lagi bergantung pada mixer audio tampilan (tetap dibisukan, jadi suara juga tidak dobel). Strip audionya tetap tampil sejak awal.
- **Pengaman tambahan:** kalau mixer audio tampilan tertahan, semua video tetap jalan (dibisukan sementara lalu didorong maju). Kalau perangkat suara monitor yang dipilih macet, KLM pindah ke perangkat bawaan Windows dan mencatatnya di Laporan Kesehatan.
- Perbaikan kecil dari hasil pindai galat otomatis: galat saat menggambar input yang sedang dimuat ulang, prosesor audio (PCM HP/mesin, efek audio) yang bisa mati saat keluarannya terlepas, dan galat "Shared texture … not found" di konsol.

### Baru di v1.22.0-beta.6 — Perbaikan suara dobel
Versi uji (beta, PC):
- **Suara input video tidak lagi dobel.** Suara video sekarang dikerjakan mesin native, tapi elemen video di tampilan KLM kadang ikut berbunyi langsung ke speaker. Ini terjadi kalau suara dari mesin tiba lebih dulu sebelum video selesai dimuat. Sekarang elemen video/audio selalu ditangkap mixer KLM, dan dibisukan saat suaranya diambil dari mesin. Perbaikan yang sama berlaku untuk input Audio file, Playlist, dan aliran/URL video.
- Uji otomatis baru: nada 1 kHz −20 dBFS di file video harus tetap −20 dBFS di Master KLM, di mixer mesin, dan di rekaman (dobel = sekitar −14).

### Baru di v1.22.0-beta.5 — Lanjut otomatis lebih cepat
Versi uji (beta, PC):
- Saat live dilanjutkan otomatis, sambungan lama ke YouTube/Facebook langsung ditutup supaya sambungan baru tidak ditolak (satu stream key hanya menerima satu sambungan). Tujuan yang terputus juga dicoba ulang lebih cepat (1 detik). Di uji otomatis, jeda dari siaran terputus sampai live lagi sekitar 8 detik.
- Semua isi v1.22.0-beta.4 di bawah tetap berlaku.

### Baru di v1.22.0-beta.4 — Mesin native selalu aktif, live & rekam tidak berhenti sendiri
Versi uji (beta, PC):
- **Mesin native selalu aktif**, dan pilihan untuk mematikannya dihapus. Semua bagiannya (rekam, live, SRT, NDI, kamera virtual, monitor luar, KLMCAM, kamera USB, mixer audio) selalu lewat mesin. Pengaturan lama yang pernah mematikannya dinyalakan kembali otomatis. Kalau mesin berhenti, mesin dinyalakan lagi otomatis tanpa batas.
- **Live & rekam selalu lewat mesin native.** Dulu satu input yang belum siap (mis. KLMCAM yang HP-nya belum tersambung, atau file yang masih dimuat) membuat seluruh live jatuh ke jalur tampilan. Akibatnya bitrate melebihi setelan, kecepatan di bawah 1× (YouTube buffering), dan live ikut berhenti saat tampilan dimuat ulang. Sekarang hal seperti itu hanya muncul sebagai catatan, dan KLMCAM yang belum tersambung tampil "menunggu HP", bukan hitam.
- **Live tidak berhenti sendiri.** Kalau siaran terputus tanpa ditekan stop (mesin berhenti, pengirim berhenti), KLM menyambung ulang otomatis ke tujuan yang sama (YouTube/Facebook melanjutkan siaran yang sama). Siaran yang dibuat lewat akun tidak diakhiri. Statusnya tampil "LIVE menyambung ulang…".
- **Rekaman tidak berhenti sendiri.** Kalau rekaman terputus, file yang sudah terekam tetap utuh dan rekaman otomatis berlanjut ke file baru.
- **SRT & NDI** yang terputus juga dinyalakan lagi otomatis.

### Baru di v1.22.0-beta.3 — KLMCAM & Call di proses terpisah
Versi uji (beta, PC):
- **KLMCAM dan KLM Call kini ditangani proses terpisah.** Kalau tampilan KLM dimuat ulang atau crash, HP kamera dan tamu Call tetap tersambung. Gambar dan suaranya tetap tayang di Program, rekaman, dan siaran (lewat mesin native). Setelah tampilan pulih, kamera langsung dipakai lagi tanpa menyambung ulang.
- Talkback ke operator kamera dan return feed (Program + mix-minus) ke tamu Call tetap jalan.
- Butuh mesin native aktif. Kamera yang tersambung sebelum mesin siap dipindahkan otomatis saat tidak sedang tayang. HP lewat internet (NetLink) tetap ditangani tampilan KLM.
- Bisa dimatikan di Pengaturan → Performa ("KLMCAM & KLM Call di proses terpisah"). Saat dimatikan, kamera diambil alih tampilan KLM (menyambung ulang sekali).

### Baru di v1.22.0-beta.2 — KLM Native lanjutan
Versi uji (beta, PC). Semua fitur baru memakai mesin native (Pengaturan → Performa → KLM Native) dan bisa dimatikan:
- **SRT, NDI, dan kamera virtual memakai encode mesin native**, jadi tetap mengalir walau tampilan KLM macet. Bisa dimatikan di Pengaturan → Performa ("SRT, NDI & kamera virtual memakai encode mesin native").
- **NDI langsung dari mesin**: gambar GPU dikirim tanpa encode/dekode ulang, sekarang **dengan audio Master**. Butuh NDI Tools / NDI Runtime (gratis, ndi.video). Bila Runtime tidak ada, KLM otomatis memakai jalur lama.
- **NDI Fill & Key**: sumber kedua "<nama> (Key)" berisi grafis/overlay saja dengan transparansi, untuk switcher lain (vMix, Ross, TriCaster, OBS). Nyalakan di Pengaturan → NDI & VCam.
- **Live HEVC / AV1 (Enhanced RTMP) dan WHIP**: ffmpeg diperbarui ke 8.x. Pilih di Pengaturan → Streaming → "Codec live" (H.264 / HEVC / AV1). Pilihan muncul hanya bila encoder-nya ada di PC (NVENC / QSV / AMF / CPU). Tujuan `whip://` / `whips://` didukung.
- **Replay multi-kamera di mesin**: Instant Replay merekam Program dan hingga 4 kamera sekaligus. Saat ditandai, semua sudut tersimpan dan bisa dipilih dengan tombol sudut di panel Replay (slow motion tetap ada).
- **Input Video Delay**: menunda input lain beberapa detik (mis. untuk menyamakan dengan audio, atau tayang ulang tertunda). Tambah Input → Video Delay.
- **Animasi keyframe di Title Designer**: tiap elemen bisa bergerak, berubah ukuran, berputar, membesar atau memudar sepanjang waktu (Halus / Linear / Melambat / Mempercepat / Memantul / Lompat), bisa diulang (loop). Klik "＋ Keyframe", seret elemen ke posisi tujuannya, lalu "▶ Putar" untuk melihat hasilnya.

### Baru di v1.22.0-beta.1 — KLM Native
Versi uji (beta besar, PC). Siaran tetap jalan walau tampilan KLM macet, crash, atau dimuat ulang:
- **Mesin native menjadi inti siaran.** Program/Preview digambar GPU; rekam, live, dan MultiCorder ditulis mesin. Tampilan KLM tetap sebagai panel kendali seperti biasa. Lencana ⚡ ●●● di bilah atas (Video / Audio / Output) — klik untuk status lengkap.
- **Mixer audio di mesin:** suara file video, daftar putar, stream masuk, capture card, dan mic dicampur di mesin; panel audio tetap sama (fader, mute, EQ, gate, kompresor, Auto, ducking). Input ber-efek/VST, KLMCAM, Call, Web Browser tetap diproses KLM lalu dikirim ke mesin.
- **Semua input tampil lewat mesin**, termasuk KLM Call, Mirroring, Instant Replay, dan UTC/Score di Program (jembatan native). Video loop tetap berulang walau tampilan macet.
- **Monitor luar & MultiView milik mesin:** layar penuh di monitor ke-2 (proyektor/TV/LED) tetap tayang walau tampilan crash; MultiView native dengan jam.
- **MultiCorder native:** tiap input direkam terpisah oleh mesin dengan suara asli input itu.
- **Fitur kelas vMix Pro:** input **Mix** (Program kedua dengan Cut/Fade sendiri), **Data Source** (Google Sheets / CSV / JSON / RSS → Title), input **PDF / PowerPoint**, **Telestrator** (coret langsung di Program).
- **Fitur ala OBS:** kendali **obs-websocket v5** (Stream Deck plugin OBS, Companion, Touch Portal, OBS Blade), **replay buffer** (simpan N detik terakhir jadi MP4), rekam **HEVC**, efek **Peredam Bising Spektral**.
- Pengaturan baru di **Pengaturan → Performa → KLM Native**: mixer audio native, mic ikut mesin, monitor luar mesin, jembatan native (semua bisa dimatikan bila ada masalah).

### Baru di v1.21.0-beta.12
Versi uji (beta, PC):
- **Akun live bisa ditambah, diubah, dicentang atau dilepas SAAT live.** Akun yang baru dicentang atau ditambahkan langsung tersambung live; akun lain tidak terganggu. Mengubah server/stream key akun yang sedang live langsung menyambung dengan data baru. Melepas centang menghentikan live di akun itu saja (siaran API YouTube/Facebook-nya ikut diakhiri).
- Tiap akun kini punya pengirim sendiri dari satu encode yang sama. Bila koneksi ke satu platform putus, akun itu disambung ulang otomatis (2, 4, 8, 15, lalu tiap 30 detik) tanpa menghentikan live di akun lain. Status per akun tampil di panel Live: menyambung / LIVE / menyambung ulang.
- **Indikator render time (ms)** di samping indikator fps: lama satu frame digambar. Berwarna kuning bila mendekati batas waktu frame dan merah bila melewatinya (fps akan turun). Saat mesin native menggambar Program, yang tampil adalah waktu render mesin native.

### Baru di v1.21.0-beta.10
Versi uji (beta, PC) — **live YouTube/Facebook tidak lagi berhenti saat tampilan KLM dipulihkan:**
- Bila tampilan KLM macet lalu dipulihkan otomatis, atau proses tampilannya berhenti (crash), koneksi ke ffmpeg ikut putus dan live langsung berhenti, sehingga di YouTube/Facebook siaran berakhir beberapa menit setelah mulai. Penjaga layar hitam juga bisa memuat ulang tampilan di tengah live.
- **Mesin native nyala:** siaran tetap berjalan tanpa putus selama tampilan dipulihkan dan diambil alih lagi otomatis. Rekaman native yang sedang berjalan juga diambil alih lagi, jadi tetap bisa dihentikan dan tersimpan.
- **Mesin native mati (jalur biasa):** setelah tampilan dipulihkan, live otomatis disambung lagi ke tujuan yang sama (jeda beberapa detik).
- Selama live atau rekam, tampilan tidak lagi dimuat ulang otomatis (hanya digambar ulang).
- Catatan streaming baru (config/klm-stream.log) mencatat kapan live mulai/berhenti dan sebabnya (pesan server live, internet tidak mengejar bitrate, tampilan terputus). 12 baris terakhir tampil di laporan Kesehatan ("Catatan streaming terakhir").
- Bila proses tampilan berhenti, memori terakhirnya ikut dicatat untuk penelusuran.

### Baru di v1.21.0-beta.7
Versi uji (beta, PC) — **running text tidak memenuhi lebar layar walau Jarak samping sudah 0:**
- Penyebab: Windows bisa mengecilkan jendela tersembunyi tempat grafis UTC digambar ke "area kerja" layar (layar dikurangi taskbar, mis. 1920×1032) saat taskbar / resolusi / skala layar berubah atau monitor bangun dari tidur. Akibatnya semua grafis UTC ikut mengecil ±4% dan bergeser ke tengah sampai KLM dibuka ulang, sehingga running text selalu menyisakan celah kiri-kanan.
- Kini ukuran halaman grafis dijaga tetap sama dengan output (dikembalikan otomatis dalam ±2 detik), dan selama ukurannya belum kembali grafis tetap digambar pas di posisi & ukuran yang benar.
- Jarak samping 0 + Geser horizontal 0 = running text tepat dari tepi kiri sampai tepi kanan layar.
- Laporan Kesehatan menampilkan baris "Grafis UTC ukuran halaman".

### Baru di v1.21.0-beta.6
Versi uji (beta, PC) — **mixer audio dengan banyak channel bisa digeser**:
- **Mixer tidak bisa digeser ke samping.** Dengan banyak channel, strip paling kanan terpotong: di tata letak Program besar panelnya memotong isi yang melebar, dan di tata letak lain hanya bisa lewat bilah gulir tipis (roda mouse tidak berfungsi). Kini mixer digeser mendatar di dalam panelnya sendiri dengan **roda mouse**, bilah gulir, atau sentuh — posisinya tidak lagi melompat kembali ke kiri.
- **Fader tidak bisa digeser / terlepas di tengah geseran.** Tiap perubahan (volume Master/Bus, status input, info HP) menyusun ulang panel ±120 ms kemudian sehingga fader yang sedang digeser diganti elemen baru. Kini panel tidak disusun ulang selama mouse ditekan atau sedang mengetik di dalamnya (berlaku untuk semua tab panel: Audio, UTC Acara, UTC Score, KLMCAM, Title, Replay, Daftar Putar, PTZ, Skrip). Volume yang diubah dari HP Remote / API tetap langsung terlihat di fader.
- **Semua deretan yang hanya bisa digeser mendatar** (tab panel, bilah bawah, baris tombol, isi kolom samping yang melebar) kini ikut bergeser dengan roda mouse biasa.

### Baru di v1.21.0-beta.5
Versi uji (beta, PC) — **input video / Daftar Putar tidak berjalan (membeku di 0:00):**
- Saat Program memakai mesin native, suara video diambil alih mesin native dan sumber suara elemen video dilepas dari mixer. Chromium versi baru menghentikan jam putar elemen video yang suaranya tidak lagi "ditarik" Web Audio → video membeku di 0:00 walau berstatus Play, dan mesin native (yang mengikuti waktu elemen) ikut membeku. Terbukti di PC pengguna: begitu sumber dilepas, posisi video berhenti. Kini setiap sumber suara elemen tetap tersambung ke penarik bisu, jadi video terus berjalan dan suaranya tetap dari mesin native (tidak dobel).
- Laporan Kesehatan: baris "Media" — posisi tiap video/daftar putar, jalan/jeda, sumber suara (elemen / mesin native), status mesin audio.

### Baru di v1.21.0-beta.4
Versi uji (beta, PC) — perbaikan tombol & T-bar transisi:
- **T-bar bolak-balik.** Begitu T-bar sampai ujung, transisi selesai lalu posisinya dianggap 0 lagi; tangan yang masih menahan/menggeser sedikit di ujung langsung memulai & menyelesaikan transisi balik berulang-ulang, sehingga Program bolak-balik dan sering berakhir di input semula (T-bar terlihat tidak berfungsi). Kini sesudah selesai, gerakan T-bar diabaikan sampai dilepas. Berlaku juga untuk T-bar di HP Remote (SetFader).
- **Klik ganda tombol transisi** (atau menekan lagi karena tak sabar) dulu menyelesaikan transisi lalu langsung transisi BALIK — gambar kembali ke semula. Kini tekanan kedua ke tujuan yang sama diabaikan.
- **CUT saat transisi berjalan** dulu memotong balik ke input semula; kini langsung menyelesaikan ke tujuan transisi.
- **Shortcut keyboard mati sesudah memakai T-bar / mengganti efek transisi** (Spasi = Cut, Enter = transisi, Q, B): fokus kini dilepas otomatis sehingga shortcut langsung berfungsi lagi.
- Bila Preview sama dengan Program, tombol transisi/CUT/Quick Play/T-bar kini memberi tahu ("pilih input lain ke Preview dulu") — dulu diam saja.
- Durasi transisi dibatasi 50–10.000 ms; Enter/Esc di kotak durasi langsung kembali ke shortcut.

### Baru di v1.21.0-beta.3
Versi uji (beta, PC + APK HP) — kedip/kilatan KLMCAM saat kamera digerakkan:
- **Gambar tidak pernah tayang mundur.** Frame KLMCAM diproses berdua secara paralel; kadang frame yang lebih lama selesai belakangan lalu tetap ditayangkan sesudah frame yang lebih baru. Saat kamera diam tidak terlihat, tapi saat kamera digerakkan tampak seperti kedip/kilatan. Kini frame yang tertukar urutan dibuang di dua tempat (pengirim ke mesin native & mesin native).
- **Tafsiran warna dikunci per kamera.** Saat kamera digerakkan, WebRTC mengganti resolusi/dekoder dan info warnanya bisa ikut berganti (rentang penuh ↔ terbatas) → gambar sesaat lebih kontras/pucat. Kini dikunci; rentang penuh juga dideteksi dari isi gambar. HP tegak (1080×1920) tidak lagi berpindah jalur konversi.
- **AE KLMCAM tidak mengejar saat kamera digerakkan:** selama gambar berubah cepat (lampu/jendela lewat di bingkai), kecerahan ditahan sampai gambar tenang ±1,5 detik.
- **Kunci orientasi di HP:** saat kamera dinyalakan orientasi layar dikunci pada posisi HP saat itu (APK), jadi gambar tidak berputar tegak ↔ mendatar ketika HP dimiringkan. Tombol 🔒/🔓 baru untuk membuka/mengunci.
- **Tidak macet 1,6 detik saat HP menyambung:** pustaka WebRTC kini disiapkan saat KLM dibuka (layar pembuka) dan sertifikat koneksi dipakai ulang — sebelumnya disiapkan saat HP pertama menyambung di tengah acara.
- KLMCAM yang sempat mengalami galat sesaat kembali ke mesin native otomatis begitu frame mengalir lagi (dulu tetap di jalur biasa sampai HP menyambung ulang).
- Panel KLMCAM di PC memberi tanda bila halaman kamera di HP masih versi lama. Laporan Kesehatan: versi aplikasi HP, orientasi, frame tertukar urutan, tafsiran warna, lama penyiapan WebRTC.

### Baru di v1.21.0-beta.2
Versi uji (beta, PC + APK HP):
- **KLMCAM: gambar tidak lagi berkedip & redup-terang naik-turun.** Pengatur kecerahan otomatis KLMCAM (mode shutter *Otomatis tepat*) dulu mengukur kecerahan tiap 0,7 detik dan langsung mengubah ISO bila selisihnya ±12% — orang lewat, baju putih, atau lampu sorot sesaat membuat gambar terus naik-turun, dan di sebagian HP tiap perubahan memunculkan kedip sesaat. Kini kecerahan diukur rata-rata ±2,5 detik, baru disesuaikan bila selisihnya berarti (±0,35 EV) dan bertahan, lalu berhenti begitu pas — perubahan ISO turun dari ±16×/menit menjadi hanya saat cahaya ruangan benar-benar berubah.
- **Tempat sangat terang (lampu kuat / luar ruangan):** dulu shutter dipercepat di bawah periode kedip lampu listrik sehingga muncul kedip/garis di bawah lampu LED/neon. Kini kecerahan diserahkan ke pengatur otomatis kamera HP sendiri (punya anti-kedip 50/60 Hz bawaan) dan kembali ke shutter tepat begitu tempat meredup.
- Bila mesin native menerima frame KLMCAM yang kadang tanpa info warna, tafsiran warnanya kini dikunci per kamera (tidak berganti-ganti antar frame).
- Laporan Kesehatan: mode exposure tiap kamera HP, shutter/ISO, berapa kali ISO diubah per menit, listrik 50/60 Hz, perubahan resolusi dari HP & pergantian tafsiran warna — untuk melacak sisa kedip bila masih ada.
- Halaman kamera HP di browser ikut diperbarui lewat PC; aplikasi KLM HP (APK) perlu diperbarui ke versi ini.

### Baru di v1.21.0-beta.1
Versi uji (beta, PC):
- **Bitrate bisa diubah saat sedang live, tanpa menghentikan stream.** Panel Live → *Bitrate & internet* (atau Pengaturan → Streaming). Dengan mesin native, bitrate encoder H.264 diganti di tempat — siaran tidak putus dan tidak menyambung ulang. Tanpa mesin native, bitrate baru diterapkan dengan sambung ulang singkat ±2 detik.
- **Bitrate dinamis (otomatis mengikuti kecepatan internet).** KLM memantau data yang belum terkirim ke server live: begitu upload tersendat, bitrate langsung diturunkan mendekati kecepatan upload yang terukur; saat internet lega, bitrate dinaikkan bertahap sampai batas *Maksimum* agar kualitas setinggi yang bisa ditampung internet. Atur *Minimum* & *Maksimum* di panel Live. Status (lancar/tersendat/padat, laju terkirim, antrean) tampil di panel Live dan laporan Kesehatan. Berlaku untuk streaming lewat mesin native.
- **LUT profesional untuk semua input** (kamera, KLMCAM, video, capture, gambar, dll.) di Pengaturan Input → *Koreksi Warna*: 20 tampilan siap pakai dengan pratinjau dari gambar input — Natural (Natural Bersih, Kulit Natural, Hidup/Acara, Aman Siaran Rec.709), Sinematik (Teal & Orange, Film Hangat/Dingin, Matte, Moody, Bleach Bypass, Golden Hour), Kondisi cahaya (lampu kuning/tungsten, lampu neon/LED kehijauan, cahaya redup, luar ruangan terik, panggung/masjid lampu LED, HP Log/datar → normal), Kreatif (hitam putih, sepia). Kekuatan LUT bisa diatur 0–100%.
- **Impor file .cube** (DaVinci Resolve, Premiere, LUT kamera S-Log/V-Log/C-Log/HLG, dll.; 3D maupun 1D). Salinan ringkas ikut tersimpan di sesi, jadi warna tetap sama walau file aslinya dipindah.
- **Detail & cahaya:** ketajaman (unsharp mask pada luminansi, tanpa halo/pinggiran warna), eksposur ±2 EV, suhu warna & tint — dihitung di ruang cahaya linear seperti di kamera.
- Mesin native (GPU) dan mesin biasa memakai rumus yang sama: hasil warna di monitor, Program, rekaman, dan streaming identik.

### Baru di v1.20.1-beta.3
Versi uji (beta, PC):
- **Resolusi & fps output tidak pernah berubah sendiri lagi.** Laporan pengguna: output 1080p 50 tiba-tiba menjadi 960×540 30p. Penyebabnya fitur *performa otomatis* yang menurunkan output bertahap (720p → 30 fps → 540p) bila fps tampilan sempat turun — termasuk saat Program sebenarnya digambar mesin native GPU dan output tetap mulus. Kini performa otomatis hanya meringankan thumbnail & efek tampilan, lalu (bila tetap berat) memberi saran sekali tanpa mengubah apa pun. Memilih mode performa (Hemat/Seimbang/Kualitas, juga lewat chip di bilah bawah) juga tidak lagi mengubah resolusi/fps output. Pengguna yang outputnya sudah terlanjur turun cukup menyetel ulang sekali di Pengaturan → Output.
- **Running text kadang hanya tampil bingkainya (teks hilang):** saat lapisan grafis dijeda lalu dilanjutkan, teks running text yang digulir mixer ikut terhapus padahal halaman grafis tetap menyembunyikan teksnya. Kini teks disimpan selama jeda dan halaman grafis diminta mengirim ulang teksnya setiap lapisan dilanjutkan.
- Laporan Kesehatan: beku tampilan kini dicocokkan dengan langkah KLM yang lama di dalamnya (pesan KLMCAM lewat internet, buka/tutup koneksi HP) untuk melacak beku ±1,8 detik yang masih tercatat sekali per sesi.
- Diuji ulang: 16 rangkaian uji otomatis + uji jalan panjang lulus.

### Baru di v1.20.1-beta.2
Versi uji (beta, PC): laporan Kesehatan lebih lengkap untuk dua hal yang masih tersisa di v1.20.0 —
- **Grafis UTC di mesin native**: lapisan mana yang tampil, mana yang sudah/belum diterima mesin GPU (laporan v1.20.0: Program 30% tidak native karena "menunggu grafis UTC").
- **Memori tampilan JS + Blink (DOM, kanvas, gambar)** dan tanda jeda pembersihan memori (GC) di frame panjang — beku ±1,8 detik yang tercatat 3× selalu terjadi di penanganan pesan yang isinya sangat ringan, sehingga dugaan terkuat adalah jeda GC.
- Berisi semua perbaikan v1.20.1-beta.1.

### Baru di v1.20.1-beta.1
Versi uji (beta, PC) — lanjutan dari laporan Kesehatan v1.20.0:
- Laporan Kesehatan tidak lagi mencatat "tersendat ±1 detik" saat jendela KLM diperkecil, disembunyikan, atau tertutup jendela lain (frame tampilan memang dijeda saat itu; output & monitor native tetap jalan). Jumlahnya ditampilkan terpisah.
- Menyalakan lapisan grafis UTC (saat menambah input UTC Acara/Score) lebih ringan: shader dikompilasi di latar dan tidak lagi menunggu proses link selesai.
- Pemeriksaan "menu/dialog menutupi monitor native" tidak lagi memaksa tata letak tiap 80 ms bila tidak ada menu/dialog terbuka (tercatat ±50–130 ms saat tampilan berubah).

### Baru di v1.20.0
Versi stabil (PC + APK, 4 Desember 2026) — gabungan semua perbaikan & fitur v1.20.0-beta.2 s.d. beta.28:
- **Tata letak "Program besar"** (menu Tata letak, kanan/kiri): Program besar dengan bilah transisi di bawahnya, kolom samping berisi Preview + tab panel; panel lengkap UTC Acara/Score terbuka di kolom samping; jendela diperkecil = tampilan ikut mengecil dengan susunan sama. Tampilan kartu, tab, menu & dialog dirapikan; menu tidak lagi tertutup monitor; tally merah/hijau jelas.
- **Fitur siaran baru:** Monitor Kesehatan, Undo/Redo, meter LUFS + limiter true-peak, Output Vertikal 9:16, komentar live YouTube/Facebook di layar, talkback ke operator KLMCAM, Rundown, kontroler MIDI, rekam audio multitrack WAV, subtitle otomatis (+ .srt).
- **UTC Acara:** preset menyimpan set grafis lengkap termasuk logo utama (tiap preset bisa berlogo berbeda, ikut saat diunduh/impor); grafis UTC tidak lagi sesekali hilang dari Program; tombol panel lengkap dirapikan.
- **Pemulihan layar hitam** otomatis (driver grafis reset / PC bangun dari tidur).
- **Lebih stabil & lancar:** pembukaan KLM tidak lagi tertahan ±20 detik di PC yang memakai deteksi proxy otomatis Windows; fps tidak lagi tampak anjlok saat ada perubahan dan perubahan tampil dalam ±1 frame; fader/talkback/rundown tidak membangunkan render penuh; simpan pengaturan/sesi & undo dikerjakan saat senggang; beku ±2 detik dari koneksi KLMCAM internet diperbaiki; lapisan UTC dinyalakan bertahap.
- **KLMCAM ke mesin native GPU** kini dikonversi dengan shader sendiri — berjalan juga di GPU yang menolak D3D11 Video Processor (mis. sebagian NVIDIA), sehingga Program dari KLMCAM bisa digambar GPU dan tidak ikut tersendat saat tampilan sibuk.
- **Laporan Kesehatan** (Salin laporan) merinci pembukaan, frame panjang beserta aksi/kode/pesan penyebabnya, persentase Program native, status KLMCAM native per kamera, KLMCAM internet, memori JS.

### Baru di v1.20.0-beta.28
Versi uji (beta, PC): **KLMCAM kini bisa digambar mesin native GPU di PC yang menolak Video Processor (mis. sebagian NVIDIA)**.
- Laporan Kesehatan menunjukkan KLMCAM → mesin native gagal dengan "input view": driver GPU menolak D3D11 Video Processor untuk konversi warna frame kamera, sehingga Program dengan KLMCAM selalu digambar tampilan KLM (ikut tersendat bila tampilan sibuk).
- Frame KLMCAM kini dikonversi YUV→RGB dengan shader sendiri (berjalan di GPU apa pun, rumus warna sama dengan sebelumnya); mesin native juga dibuat dengan dukungan video resmi bila driver mengizinkan. Galat tidak lagi dikirim tiap frame.
- Laporan Kesehatan: frame panjang di penanganan pesan KLMCAM/HP kini menyebut jenis pesan, ukuran, dan lama baca/tangani — untuk melacak beku ±1,8 detik yang masih tercatat.

### Baru di v1.20.0-beta.27
Versi uji (beta, PC): **perbaikan beku ±2 detik dari koneksi KLMCAM internet, dan tambah input UTC lebih halus**.
- Laporan Kesehatan menunjuk tampilan beku 1,9 detik di penanganan pesan KLMCAM internet (NetLink). Penyebab yang ditemukan: bila satu pesan dari broker berisi banyak paket (mis. setelah jaringan tersendat), sisa data disalin ulang untuk setiap paket — makin banyak makin lambat (12.000 paket: 2,7 detik). Sekarang dibaca sekali jalan (5 ms untuk tugas pertama) dan banjir paket dicicil ke tugas berikutnya. Karena Program dari KLMCAM digambar oleh tampilan KLM, beku ini dulu juga membekukan output.
- Menambah input UTC Acara/Score: lapisan grafis dinyalakan satu per satu saat senggang (dulu beberapa lapisan sekaligus → tersendat ±0,2 detik).
- Laporan Kesehatan: status KLMCAM → mesin native per kamera (kenapa Program tidak digambar GPU), statistik KLMCAM internet, memori JS tampilan, dan tanda bila tersendat disebabkan jeda pembersihan memori (GC).

### Baru di v1.20.0-beta.26
Versi uji (beta, PC): **KLM tidak lagi tertahan ±20 detik saat dibuka di PC yang memakai "deteksi proxy otomatis"**.
- Penyebab yang ditemukan dari laporan Kesehatan: halaman KLM sendiri (127.0.0.1) ikut menunggu pencarian proxy otomatis Windows (WPAD / skrip proxy). Bila server proxy itu tidak menjawab, semua permintaan tertahan sampai habis waktu (±21 detik di Windows) — layar pembuka lama dan grafis UTC ikut terlambat.
- Kini KLM membaca pengaturan proxy Windows sendiri dan memasangnya langsung: tanpa proxy / deteksi otomatis → koneksi langsung; proxy manual tetap dipakai (alamat lokal & jaringan lokal selalu langsung); skrip proxy kantor diunduh di latar belakang dan tetap dipakai untuk internet.
- Laporan Kesehatan kini merinci pembukaan dari sisi proses utama (server, halaman, bundle, tampil, ID perangkat, macet), berapa persen Program/Preview digambar mesin native beserta alasannya bila tidak, dan posisi kode untuk setiap frame panjang.

### Baru di v1.20.0-beta.25
Versi uji (beta, PC): **angka fps tidak lagi anjlok sesaat setiap kali ada perubahan, dan perubahan langsung tampil**.
- Penyebab yang ditemukan: saat gambar diam, KLM menghemat render (6 fps). Begitu ada perubahan, angka fps di bilah bawah sempat menunjukkan 6 lalu 20–40 selama ±1–2 detik — itu hitungan yang tercampur masa hemat, bukan output yang benar-benar turun. Sekarang hitungan dimulai ulang saat render kembali penuh → angka tetap stabil (mis. 60 fps).
- Perubahan setelah diam (pilih Preview, cut, ganti title, dll.) kini tampil dalam ±1 frame; dulu bisa tertunda ±0,1–0,17 detik karena menunggu jadwal frame hemat.
- Performa otomatis tidak lagi bisa salah membaca fps rendah palsu tersebut lalu menurunkan kualitas.
- Laporan Kesehatan: frame panjang saat KLM baru dibuka (jendela belum tampil) dipisahkan dan tidak lagi dicatat sebagai "tersendat"; ditambah lama pembukaan per tahap dan ringkasan kelancaran tampilan 5 menit terakhir.

### Baru di v1.20.0-beta.24
Versi uji (beta, PC): **fps lebih stabil saat mengubah pengaturan, membuka tab, menggeser fader**.
- Angka fps di bilah bawah kini menunjukkan fps **output mesin native (GPU)** bila mesin native sedang menggambar Program — itulah yang terekam/tersiar. Dulu yang tampil fps tampilan antarmuka, yang memang turun saat antarmuka sibuk walau output tetap mulus.
- Menggeser fader / mute audio, HP tersambung, talkback, rundown tidak lagi membuat Preview & Program digambar ulang penuh terus-menerus.
- Simpan pengaturan & simpan otomatis sesi tidak lagi menulis data besar di tengah frame — digabung dan dikerjakan saat senggang (tetap tersimpan saat KLM ditutup/dibuka ulang/update).
- Undo tidak lagi memeriksa seluruh input tiap 1,5 detik; pencatatan dikerjakan saat senggang.
- Render cadangan hanya menyala bila jendela benar-benar diminimize (dulu ikut menyala saat PC sibuk sehingga justru menambah beban).
- Gambar kecil kartu input bersumber grafis/title diperbarui ±15 fps dan dilewati sebentar saat antarmuka sedang sibuk; lencana kartu native tidak dihitung ulang tiap frame.
- Membuka panel lengkap UTC tidak lagi membekukan tampilan untuk memindah fokus.
- Kesehatan → *Salin laporan* kini mencatat **frame panjang** (kapan tampilan tersendat, aksi apa yang memicunya, dan bagian kode mana) agar sisa tersendat di PC Anda bisa dilacak tepat.

### Baru di v1.20.0-beta.23
Versi uji (beta, PC): **Preset UTC Acara menyimpan set grafis lengkap termasuk logo utama**.
- *Simpan preset* kini ikut menyimpan **logo utama** dan semua logo yang dipakai grafis (lower third, title, logo pojok, lokasi, dll.). Saat preset dimuat, logo utamanya ikut berganti — tiap preset bisa memakai logo berbeda (mis. preset "Nikahan A" logo keluarga A, preset "Pengajian" logo masjid).
- Daftar preset menampilkan gambar kecil logo utamanya.
- Menghapus logo dari tab Logo tidak lagi merusak preset: file logo tetap disimpan bila masih dipakai preset, dan logo kembali saat preset itu dimuat.
- Tombol ⬇ Unduh preset kini menyertakan gambar logonya, sehingga file preset bisa diimpor di PC lain lengkap dengan logo.
- Preset lama (tanpa data logo) tetap bisa dimuat seperti biasa; klik *⟳ Timpa* sekali untuk menyimpan logo utamanya.

### Baru di v1.20.0-beta.22
Versi uji (beta, PC): **perbaikan ganti tata letak** — saat panel lengkap UTC Acara/Score sedang terbuka di tata letak Klasik, memilih *Program besar + Preview di kanan/kiri* tidak berlaku (tampilan tetap Klasik sampai panel ditutup). Sekarang langsung pindah: panel lengkap ikut ke kolom samping di bawah Preview. Bolak-balik Klasik ↔ Program besar kanan/kiri dengan panel terbuka maupun tertutup sudah diuji.

### Baru di v1.20.0-beta.21
Versi uji (beta, PC + APK) — 5 fitur siaran berikutnya:
- **Talkback ke operator KLMCAM**: tahan tombol **Bicara** (per kamera) / **Bicara semua** di tab KLMCAM, atau tahan **T** di keyboard. Suara sutradara hanya terdengar di HP kameramen (pakai earphone), tidak masuk siaran; mic HP otomatis diam selama sutradara bicara. Mic talkback dipilih di Pengaturan → Audio.
- **Rundown (susunan acara)**: tab baru *Rundown* — segmen berisi input, transisi, grafis + teks lower third, durasi dengan hitung mundur, catatan operator, lanjut otomatis. Satu tombol **Berikutnya**; segmen berikutnya disiapkan di Preview; jam rundown tampil di bilah atas. Ikut tersimpan di preset.
- **Kontroler MIDI**: Pengaturan → MIDI → *Tambah* → gerakkan fader / tekan tombol (dipelajari otomatis). Fader → volume input / Master / Bus / T-bar; tombol → Cut, transisi, Preview/Cut input, Overlay, Rekam, Streaming, Rundown, Talkback (tahan) atau fungsi KLM apa saja. Lampu tombol mengikuti tally.
- **Rekam audio multitrack**: Pengaturan → Rekam → Audio multitrack — Master, Bus A, Bus B dan input pilihan (ISO, pre-fader) direkam sebagai **WAV 24/16-bit terpisah** bersamaan dengan Rekam, sejajar sampel demi sampel.
- **Subtitle otomatis**: tab Live → *Subtitle otomatis* → *Buka pendengar* (halaman pengenal suara di Chrome/Edge, gratis, bahasa Indonesia/Jawa/Sunda/…) → *Tampilkan di layar*. Teks tampil sebagai subtitle 2 baris lewat Overlay; transkrip bisa disimpan sebagai **.srt**.

### Baru di v1.20.0-beta.20
Versi uji (beta, PC): penyempurnaan Monitor Kesehatan — tidak ada notifikasi di 45 detik pertama setelah KLM dibuka (beban tinggi saat memuat itu wajar), dan frame mixer tidak dianggap turun saat jendela KLM diminimize. Berisi semua fitur beta.19.

### Baru di v1.20.0-beta.19
Versi uji (beta, PC) — 5 fitur siaran profesional:
- **Monitor Kesehatan** (indikator *Sehat / Perhatian / Masalah* di bilah atas): CPU PC & KLM, memori, frame mixer, beban GPU mesin native, sisa disk folder rekaman (± berapa jam lagi), encoder & jaringan streaming, tampilan tersendat, loudness. Peringatan muncul **sebelum** masalah terlihat di siaran; klik untuk rincian, grafik 5 menit, catatan kejadian (termasuk pemulihan layar hitam) & tombol **Salin laporan**.
- **Undo / Redo** (Ctrl+Z / Ctrl+Y, juga di menu Preset): hapus/tambah/urutan input, nama, posisi & crop, warna, key, layer, audio, transisi. Aman saat live — input lain tidak dimuat ulang dan Program/Preview tidak berpindah.
- **Meter LUFS + limiter true-peak** (strip *LOUDNESS* di tab Audio): Momentary, Short-term, Integrated (standar ITU BS.1770 / EBU R128), True Peak, pengurangan limiter; target YouTube -14, Facebook -16, acara -18, TV -23. Limiter Master kini lookahead true-peak (batas -1 dBTP, bisa diatur di Pengaturan → Audio).
- **Output Vertikal 9:16** (tombol *Vertikal 9:16* di bilah bawah): live ke TikTok / Instagram / YouTube Shorts dan/atau rekam vertikal **bersamaan** dengan siaran horizontal. Mode *Penuh + latar blur* (grafis tetap utuh) atau *Potong 9:16*, judul atas, teks bawah, logo.
- **Komentar live di layar** (tab Live → *Komentar live*): komentar YouTube & Facebook dari siaran akun mode API (atau tempel link live YouTube / ID video Facebook) — klik *Tampilkan* untuk menayangkannya sebagai grafis lewat Overlay (otomatis hilang setelah beberapa detik).

### Baru di v1.20.0-beta.18
Versi uji (beta, PC) — pemeriksaan & perapian menyeluruh:
- **Menu klik kanan** kini tertutup dengan **Esc** (juga saat jendela diubah ukurannya / pindah aplikasi) dan bisa dipilih dengan panah atas/bawah; menu atas (Preset, Output, Tata letak) juga tertutup dengan Esc.
- Pesan panjang di gambar pengganti input (mis. UTC Acara/Score yang belum siap) kini **dibungkus beberapa baris**, tidak lagi terpotong di kiri-kanan.
- **Pembersihan kode:** sisa fitur grid kotak input yang sudah tidak dipakai (mode Program besar memakai 1 Preview), tombol gerigi tersembunyi di kartu, variabel & fungsi yang tidak terpakai, serta daftar jadwal di tab Turnamen UTC Score yang dihitung tapi tidak pernah ditampilkan — dihapus. Tidak ada fitur yang berubah.

### Baru di v1.20.0-beta.17
Versi uji (beta, PC): panel lengkap UTC Acara — tombol **naik, turun, duplikat & hapus** di Lower Third, Title, Lokasi, Sosial Media & Logo dipindah ke **bawah** tiap kartu; baris atas kartu kini hanya nomor, nama, tanda ON AIR & tombol Tampilkan, sehingga nama tidak lagi terpotong.

### Baru di v1.20.0-beta.16
Versi uji (beta, PC):
- **KLM dibuka langsung maksimal** (tampilan 100%).
- **Panel lengkap UTC Acara:** tombol **Tampilkan / Sembunyikan** di Lower Third, Title, Lokasi, Sosial Media & Logo kini kecil di **kanan atas** tiap kartu, sebaris dengan nama.
- **Panel lengkap UTC Score:** kolom babak & waktu dibuat lebih kecil dan selalu di **tengah** antara Tim A dan Tim B (juga saat panel di kolom samping). **Tambahan waktu** kini diatur dulu dengan − / + (belum tampil), lalu ditayangkan dengan tombol **"Tampilkan +N menit"** (tekan lagi = sembunyikan).
- **UTC Score/Acara kadang hilang dari Program:** kiriman grafis yang sesekali habis waktu tidak lagi membuat lapisan grafis berpindah jalur & dibuat ulang tiap 20 detik (penyebab grafis sesekali hilang); percobaan ulang jalur GPU kini makin jarang.

### Baru di v1.20.0-beta.15
Versi uji (beta, PC): **pemulihan layar hitam**. Bila jendela KLM tiba-tiba hitam padahal aplikasi masih berjalan (mis. proses GPU berhenti karena driver grafis reset, layar/PC tidur lalu bangun), KLM kini otomatis menggambar ulang tampilan, dan bila tetap hitam ±2 menit, memuat ulang tampilan dengan sesi terakhir dipulihkan. Kejadiannya dicatat di `%APPDATA%\KLM Mix\config\klm-app.log` untuk diagnosa.

### Baru di v1.20.0-beta.14
Versi uji (beta, PC): perbaikan skala tampilan — **dimaksimalkan / layar penuh = ukuran asli (100%)**. Saat **Restore Down** (jendela tidak dimaksimalkan), semua tampilan ikut mengecil sebanding ukuran jendela terhadap layar, dengan susunan yang sama seperti saat dimaksimalkan. (beta.13 keliru memakai patokan tetap 1600×900 sehingga tampilan ikut mengecil walau jendela dimaksimalkan di layar yang lebih kecil / berskala Windows 125%+.)

### Baru di v1.20.0-beta.13
Versi uji (beta, PC):
- **Jendela diperkecil = semua tampilan ikut mengecil** (seperti zoom, tetap 1 layar) dengan susunan yang sama — tidak lagi berganti susunan (patokan diperbaiki di beta.14).
- Tulisan "Mulai produksi Anda", keterangannya & logonya dihapus dari tampilan kosong (semua mode); tombol tambah input cepat tetap ada.
- Mode Program besar: **bilah transisi di bawah Program 1 baris** (huruf & tombol diperkecil) dan judul "Input" + jumlahnya di bawah transisi dihapus.

### Baru di v1.20.0-beta.12
Versi uji (beta, PC) — mode Program besar: **Panel lengkap UTC Acara & UTC Score kini terbuka di kolom samping** (di tempat tab panel, di bawah Preview) — Program, bilah transisi & daftar input tetap terlihat, tidak lagi berganti ke halaman/susunan lain. Isi panel tersusun 1 kolom ke bawah & bisa digulir: UTC Acara (saklar grafis + Opening/Closing → menu → editor → pratinjau grafis), UTC Score (konsol skor & jam → monitor & grafis cepat). Tombol "Tutup panel" kembali ke tab panel. Di jendela sempit/tegak panel lengkap tetap memakai ruang kerja besar seperti sebelumnya.

### Baru di v1.20.0-beta.11
Versi uji (beta, PC) — mode Program besar: isi semua tab di kolom samping (UTC Acara, UTC Score, KLMCAM, Live, dll.) kini tersusun rapi **ke bawah dalam 1 kolom** dan bisa **digulir**. UTC Acara: Panel lengkap + tombol grafis (4 kolom) di atas, daftar isian grafis di bawahnya. UTC Score: papan skor, jam, foul/kartu & tampilan berurutan ke bawah. KLMCAM: kartu kamera selebar kolom.

### Baru di v1.20.0-beta.10
Versi uji (beta, PC) — mode Program besar:
- **Preview hanya 1:** kolom samping kini menampilkan satu monitor **Preview** (input yang sedang standby) selebar kolom, di atas tab panel. Grid kotak input tidak dipakai lagi — semua input tetap di daftar input (klik kartu = Preview, Ctrl+klik = Cut).
- **Bilah bawah** (Tambah Input, Rekam, Stream, …, UTC ACARA/SCORE, Overlay) kini **sejajar dengan daftar input** (hanya selebar kolom utama); kolom samping memanjang sampai bawah layar. Tombol dipadatkan; bila tetap tidak muat (layar kecil), bilah bisa digeser dengan roda mouse.

### Baru di v1.20.0-beta.9
Versi uji (beta, PC) — **susunan baru mode "Program besar"** (layar mendatar ≥1100 px):
- Kolom samping (kiri atau kanan, sesuai menu Tata letak): **grid preview 16:9** di atas, lalu **tab panel** (Audio, UTC Acara, UTC Score, KLMCAM, Title, Replay, …) di bawahnya sampai bawah layar — isi tab tersusun ke bawah mengikuti lebar kolom.
- Kolom utama: **Program besar**, **bilah transisi mendatar** tepat di bawah Program (Quick Play, CUT, slot transisi, T-bar, Stinger, FTB), lalu **daftar input**.
- Kolom transisi tegak di antara Program & grid dihapus. Bilah di bawah Program tetap bisa ditarik untuk memperbesar/memperkecil Program; kolom samping menyesuaikan.
- Grid preview: ≤2 kotak = 1 kolom, 3–6 kotak = 2 kolom; ukuran kotak mengecil otomatis agar tab panel tetap punya ruang.
- Saat panel lengkap UTC dibuka, monitor di atasnya memakai susunan klasik (Preview | transisi | Program); ditutup → kembali ke Program besar.
- Jendela sempit/tegak: tinggi Program dibatasi sehingga transisi & grid tidak lagi tertimpa.

### Baru di v1.20.0-beta.8
Versi uji (beta, PC) — tab UTC Acara / UTC Score & panel lengkap dirapikan (berlaku di semua tata letak):
- **Tab UTC Acara:** tanpa logo & judul (sudah ada di nama tab), tanpa tombol ON AIR (sudah ada di bilah bawah: tombol **UTC ACARA**), tanpa pilihan jenis acara, Semua OFF & Preset acara. Kiri: isian grafis (Lower Third, Title, Running Text, Lokasi, Sosial Media) berupa daftar lipat 1 baris; kanan: tombol **Panel lengkap** dan tombol grafis 3 kolom (Lower Third, Title, Running Text, Logo, Lokasi, Sosmed, Opening, Closing). Tombol Tampilkan di daftar hanya ada untuk Running Text.
- **Tab UTC Score:** tanpa logo, judul, keterangan & tombol ON AIR (ON AIR lewat tombol **UTC SCORE** di bilah bawah).
- **Panel lengkap UTC Acara (di dalam KLM):** tombol Semua OFF, UTC ACARA ON AIR dan KLM ON AIR dihapus. Lower Third: tanpa judul daftar, "Cara tampil", Sebelumnya/Berikutnya/Sembunyikan LT; Auto-hide sebaris dengan pilihan Satu per satu / Banyak sekaligus; daftar 2 kolom bila lebih dari 1. Title, Lokasi, Running Text, Sosial Media & Opening/Closing: judul daftar, tombol sebelumnya/berikutnya/sembunyikan & keterangan yang tidak perlu dihapus (Auto-hide Lokasi di samping "+ Tambah", Auto-hide Sosmed di baris "Bergantian otomatis", akun sosmed 2 kolom). Opening/Closing dinyalakan & dihentikan dari tombol OPENING / CLOSING di kolom kanan.
- **Mode Program besar:** semua tab panel bawah (UTC Acara, UTC Score, KLMCAM, Audio, dll.) dipadatkan lagi — huruf, tombol & jarak lebih kecil; tombol kamera KLMCAM 1 baris dan pengaturannya 2 pasang per baris.

### Baru di v1.20.0-beta.7
Versi uji (beta, PC):
- **Menu tidak lagi tertutup monitor:** saat menu atas (Tata letak, Preset, Output, dll.), menu klik kanan atau dialog dibuka di atas monitor Preview / Program / kotak grid, gambar monitor langsung disembunyikan sementara sehingga menu terlihat utuh.
- **Mode Program besar:** kotak grid preview kini berbentuk **16:9 seukuran kartu input** (tanpa bilah hitam). **Program bisa ditarik** lewat bilah di bawah monitor Program — diperbesar → kotak grid mengecil, diperkecil → kotak grid membesar; kolom transisi & grid menyesuaikan otomatis (klik 2× bilah = ukuran otomatis).
- **Tally jelas:** input yang sedang di Program bergaris & bernama **merah**, yang standby di Preview **hijau** — sekarang juga berlaku di kotak grid preview (sebelumnya warna kotak grid tidak ikut berubah).
- **Lebih rapi:** keterangan "Klik = Preview…" di atas daftar input dihapus; bilah atas tidak lagi terlipat 2 baris; semua tab panel bawah (Audio, Live, UTC Acara, UTC Score, KLMCAM, Title, Replay, Playlist, PTZ, Skrip) dibuat ringkas — huruf, tombol & jarak lebih kecil agar muat di layar. UTC Acara & Score: keterangan yang tidak perlu dibuang.

### Baru di v1.20.0-beta.6
Versi uji (beta, PC): **perbaikan — menu Tata letak kini bisa dipakai** (memilih Klasik / Program besar kanan / kiri, mode klik, monitor Preview kecil). Sebelumnya pilihan di menu tidak tersimpan sehingga tata letak tidak berubah.

### Baru di v1.20.0-beta.5
Versi uji (beta, PC): di mode Program besar, kotak grid preview kini hanya berisi gambar, nama input dan gerigi ⚙ — tombol Quick / CUT / overlay 1–4 / transport tidak ditampilkan (tetap ada lewat klik kanan, gerigi, daftar input & panel). Garis waktu video di gambar tetap bisa diseret.

### Baru di v1.20.0-beta.4
Versi uji (beta, PC):
- **Tampilan kartu lebih bersih (semua mode):** bayangan gelap di bagian atas gambar dihapus, dan nomor input & ikon jenis input tidak lagi ditampilkan di atas gambar (daftar input, kotak grid, dan grid di monitor Preview). Lencana LIVE tetap. Nomor input tetap berlaku untuk shortcut / API.
- **Mode Program besar:** tiap kotak grid punya tombol **gerigi ⚙** di baris nama untuk membuka pengaturan input; tombol cepat yang muncul saat kursor di atas kotak tidak lagi menutupi baris nama. Tombol grid di monitor Preview disembunyikan (grid preview sudah di samping Program).

### Baru di v1.20.0-beta.3
Versi uji (beta, PC): grid preview di samping Program kini **3 baris setinggi Program** — 1–3 input = 1 kolom (selebar mungkin), 4–6 input = otomatis 2 kolom dengan kotak sedikit lebih kecil (**maksimal 6 input**; monitor Preview kecil, bila ditampilkan, memakai 1 kotak). Ukuran Program, panel transisi (selebar minimum, tanpa ruang kosong) dan grid dihitung bersamaan agar pas dalam 1 layar. Kartu di daftar input sedikit lebih kecil, dan bilah atas lebih ringkas di layar laptop.

### Baru di v1.20.0-beta.2
Versi uji (beta, PC):
- **Tata letak baru: "Program besar + grid preview"** (menu **Tata letak** di bilah atas). Monitor Program dibuat sangat besar; kotak-kotak preview (grid) hanya berada **di samping Program — kanan atau kiri** (digulir bila banyak), tidak ada kotak di bawah Program. Panel **transisi tetap di tengah** seperti tata letak awal: Program | Transisi | Grid (atau Grid | Transisi | Program).
- **Pindahkan input ke grid:** seret kartu ke kolom grid, atau klik kanan input → "Pindah ke grid preview". Input yang dipindah **tidak tampil lagi di daftar input** (kartunya sendiri yang pindah: gambar live, tombol, garis waktu video ikut). Kembalikan dengan menyeret ke daftar input / klik kanan → "Kembalikan ke daftar input". Ada juga "Pindahkan semua" / "Kembalikan semua".
- **Mode klik grid:** *Klik 1× = Preview, klik 2× cepat = langsung Program* (bawaan) atau *Klik 1× = langsung Program*. Kolom grid 1 atau 2 kotak; monitor Preview kecil di atas grid bisa ditampilkan.
- Besar Program bisa ditarik (garis di bawah Program, klik 2× = ukuran otomatis); ukuran otomatis menjaga daftar input & panel tetap terlihat.
- **Layar tegak / sempit:** Program penuh lebar, transisi tersusun rapi 3 baris, lalu Preview + kotak grid dalam kisi yang menyesuaikan lebar layar; tombol kotak selalu tampil untuk layar sentuh.
- Tata letak Klasik tetap sama seperti sebelumnya.

### Baru di v1.19.1
- Perbaikan: KLMCAM kembali tampil di mesin video native (pekerja frame gagal dimuat di v1.19.0).

### Baru di v1.19.0
**KLMCAM lebih real-time, lebih tajam, tetap ringan** (pasang juga APK KLM HP v1.19.0):
- **Penguat koneksi Wi-Fi** (aktif bawaan): di aplikasi HP, Wi-Fi dikunci mode **latensi rendah** selama kamera mengirim (hemat daya Wi-Fi mati, paket tidak ditahan radio). Bitrate otomatis dijaga di bawah kemampuan jaringan yang terukur → tidak ada antrean paket, gambar tetap real-time. HP & panel KLMCAM menampilkan sinyal Wi-Fi (dBm, 2,4/5 GHz, kecepatan) dan memberi saran bila sinyal lemah / memakai 2,4 GHz untuk kualitas tinggi.
- **Resolusi tinggi:** pilihan baru **1440p (2K) 30fps** dan **Maks kamera HP (hingga 4K) 30fps** — kamera memakai resolusi terbesar yang ia sanggup. Di PC, gambar yang lebih besar dari output diperkecil di **GPU** sebelum masuk mesin video, jadi 4K dari HP tetap ringan untuk PC.
- **Ringan otomatis untuk HP kentang** (aktif bawaan): bila HP tidak sanggup (encoder/CPU terbatas, fps turun), kualitas diturunkan satu tingkat sendiri (fps dipertahankan) agar tetap mulus tanpa lag; PC ikut menyesuaikan.
- **Stabilisasi (EIS) dihapus** — kamera langsung dikirim tanpa olahan tambahan (lebih ringan, tanpa jeda). OIS lensa HP tetap bekerja sendiri.
- Panel KLMCAM di PC: pilihan **Penguat Wi-Fi** & **Ringan otomatis** menggantikan "Stabil".

### Baru di v1.18.6
- **Lisensi khusus:** penjual bisa memberi fitur tertentu untuk perangkat / lisensi tertentu (dialog Lisensi menampilkan "Fitur khusus"). Lisensi biasa tidak berubah.

### Baru di v1.18.5
- Perbaikan: setelah lisensi diaktifkan (otomatis maupun manual), grafis UTC Acara / UTC Score di Program langsung terbuka tanpa perlu menutup KLM — sebelumnya masih menampilkan layar "memerlukan lisensi".

### Baru di v1.18.4
- **Aktivasi lisensi otomatis:** pembeli lisensi di lynk.id cukup membuka **🔑 Lisensi**, mengetik **email pembelian**, lalu menekan **Aktifkan otomatis**. Server lisensi memeriksa pesanan dan menerbitkan kunci untuk Device ID komputer itu (perlu internet sekali saja). Aktivasi dengan kunci manual tetap bisa.
- Tombol **🛒 Beli lisensi** di dialog lisensi membuka halaman lynk.id.

### Baru di v1.18.3
- **Kendali video langsung di kartu input:** garis waktu di bawah gambar bisa **diklik / diseret** untuk pindah posisi (arahkan kursor untuk melihat waktunya), plus tombol **Putar ulang dari awal ⏮**, **Play / Pause**, **Stop ⏹** (berhenti & kembali ke awal) dan **Loop** di baris tersendiri. Waktu posisi / durasi tampil di pojok gambar; 10 detik terakhir berubah merah dengan sisa waktu.
- Mengikuti **Mark In / Out**: garis waktu, waktu, Stop & Putar ulang memakai rentang itu; Play saat video sudah di akhir otomatis mulai dari awal. Tombol Play/Pause kartu ikut berubah sendiri saat video selesai.
- Tombol **Stop** juga di alat Preview; fungsi baru **Stop** & **PlayFromStart** untuk shortcut / API / Stream Deck. Berlaku juga untuk Daftar Putar (posisi item yang sedang diputar).

### Baru di v1.18.2
- Perbaikan & penyesuaian fitur internal (tidak ada perubahan pada cara pakai).

### Baru di v1.18.0
Rilis untuk semua pengguna — merangkum seluruh versi uji 1.18.0-beta.1 s/d beta.27:
- **Mesin video native (Direct3D 11)** — pilihan, aktifkan di Pengaturan: Program, Preview, output, kamera USB / capture card, KLMCAM, file video & gambar, daftar putar, GIF, Web Browser, Title Cepat, Virtual Set, overlay, transisi & stinger, efek, Latar AI dan grafis UTC dirender langsung di GPU — lebih ringan & mulus.
- **KLMCAM mulus tanpa lag / flicker:** gambar dari HP diterima lewat jalur baru, mengikuti 30/60 fps yang dipilih, dengan **stabilisasi gambar (EIS)**, pengaturan **shutter speed** yang tepat (aman dari kedip lampu 50/60 Hz) dan **zoom halus** dari PC maupun HP. Panel KLMCAM memberi tahu bila fps kamera tidak sebanding dengan fps output (samakan Output ke 60p/30p).
- **UTC Acara & UTC Score:** grafis zero-copy GPU yang selalu tampil di Program (tidak hilang lagi saat jendela KLM sibuk), panel lengkap rapi & responsif (saklar grafis + pratinjau di kanan, monitor Program Score di kiri), tombol **KLM ON AIR di bagian atas panel lengkap**, panel tidak lagi kosong / error, dan UTC Score bisa dioperasikan di dalam aplikasi KLM HP.
- Tangkap Layar / Jendela memakai Windows Graphics Capture, Preview setajam Program, dan saran membuka ulang KLM setelah mengubah resolusi / fps output.

### Baru di v1.18.0-beta.25
Versi uji (beta, PC): tombol KLM di panel lengkap UTC Acara kini di baris atas kolom editor (menu kiri & saklar grafis kanan tetap setinggi penuh, tidak ada yang terpotong); di layar sempit hanya ikon status yang tampil.

### Baru di v1.18.0-beta.24
Versi uji (beta, PC):
- **UTC Acara & UTC Score kembali tampil di Program.** Penyebab: grafis UTC dikirim ke mesin video native lewat tekstur GPU. Bila jendela KLM sempat sibuk ±1 detik, kiriman salinan tekstur ke jendela itu habis waktu ("transfer shared texture timed out"); setelah 5× KLM memindahkan semua lapisan grafis ke jalur CPU untuk selamanya — dan jalur CPU tidak sampai ke mesin native, sehingga grafis hilang dari Program/rekam/stream sampai KLM dibuka ulang. Sekarang selama mesin native memakai grafis UTC, gagal kirim ke jendela KLM hanya membuat kiriman itu istirahat 3 detik (jalur GPU tetap); bila tetap pindah ke CPU, jalur GPU dicoba lagi otomatis.
- **Tombol KLM (ON AIR di Program) dipindah ke bagian atas panel lengkap** UTC Acara & UTC Score: tombol "● UTC … ON AIR / tayangkan" langsung terlihat di bilah atas; klik tulisan "KLM — …" untuk CUT / AUTO / FTB / Rekam / Live.

### Baru di v1.18.0-beta.23
Versi uji (beta, PC + APK HP):
- **Panel lengkap UTC tidak lagi kosong / error.** Penyebab yang ditemukan: bila satu lapisan grafis UTC sempat gagal dimuat (server sibuk sesaat, batas waktu), *semua* lapisan grafis pindah ke alamat 127.0.0.1 — alamat yang sama dengan panel UTC — untuk selamanya. Tiap lapisan memegang 1 sambungan event, sedangkan Chromium hanya membuka 6 sambungan per alamat, sehingga berkas panel (common.js, fonts.css) mengantre selamanya → panel kosong. Sekarang lapisan hanya pindah bila nama host benar-benar tidak dikenal, dan cadangannya alamat loopback tersendiri per lapisan (127.0.0.2…), tidak pernah alamat panel. Berkas aplikasi UTC / Score / HP kini juga dilayani dari memori (tidak bisa tertahan pembacaan berkas), dan panel/grafis UTC memuat ulang dirinya sendiri bila skrip intinya tidak termuat dalam 9 detik.
- **Zoom KLMCAM halus** dari PC maupun HP: zoom digital meluncur mulus di mesin native (±100 ms, ruang log), lensa HP (zoom hardware) bergerak bertahap ±30 langkah/detik seperti tuas zoom kamera, pratinjau di HP ikut beranimasi.
- Panel KLMCAM memberi tahu bila fps kamera HP tidak sebanding dengan fps output (mis. kamera 60 fps → output 50p: tiap ±6 frame satu terlewat, gerak tampak sedikit patah). Samakan Output ke 60p/30p untuk HP 60/30 fps.
- Setelah mengubah resolusi / frame rate output, KLM menyarankan **membuka ulang aplikasi** (tombol "Buka ulang sekarang"); pengaturan sudah tersimpan.

### Baru di v1.18.0-beta.22
Versi uji (beta, PC): **jalur KLMCAM ke mesin native diganti total.**
- Dulu: frame H.264 terenkode diteruskan ke dekoder buatan sendiri di mesin native (urutan frame, frame_num, minta frame kunci, jadwal sendiri). Setiap paket Wi-Fi yang hilang/terlambat membuat gambar **berhenti** menunggu frame kunci, dan bila dekoder tertahan >3 detik monitor **berpindah ke tampilan cadangan lalu kembali (kedip)**.
- Sekarang: **WebRTC Chromium yang mendekode** (penyangga jitter, kirim ulang paket, penyamaran paket hilang, irama tayang — sama seperti video call yang mulus). Pekerja (worker) hanya menyalin frame jadi (NV12) langsung ke proses utama → mesin native. Frame tidak saling bergantung: frame yang terlewat tidak pernah membuat gambar berhenti atau rusak. Codec apa pun (H.264/VP8/VP9/AV1) bisa.
- Monitor tidak lagi berpindah ke tampilan cadangan saat jaringan tersendat sesaat (mesin menahan frame terakhir) → tidak ada kedip.
- Panel KLMCAM menampilkan "⏸ n× tersendat/mnt (jaringan)" bila frame dari HP sempat berhenti >0,3 detik.

### Baru di v1.18.0-beta.21
Versi uji (beta, PC): **KLMCAM tidak lagi berhenti-berhenti saat ada paket Wi-Fi yang dikirim ulang.** Di WebRTC, frame yang paketnya hilang menunggu kiriman ulang sementara frame sesudahnya sudah diteruskan lebih dulu (urutan tertukar). KLM dulu menganggapnya frame hilang → gambar berhenti menunggu frame kunci (terukur 22×/menit pada uji pengguna). Kini frame ditahan sebentar (≤ 250 ms, hanya saat urutan tertukar) lalu diteruskan berurutan; hanya frame yang benar-benar hilang yang membuat mesin menunggu frame kunci.

### Baru di v1.18.0-beta.20
Versi uji (beta) + APK KLM HP baru — **KLMCAM lebih mulus, tanpa freeze**.
- **Stabilisasi (EIS) di Web Worker tersendiri:** pengolahan frame tidak lagi berbagi waktu dengan halaman kamera (UI, statistik, pengatur kecerahan). Gambar analisis diperkecil di GPU — dulu frame penuh dibaca balik ke CPU setiap frame (penyebab utama tersendat di HP). Giroskop baru dipakai bila kalibrasinya jelas (HP sibuk → tetap memakai gerak gambar). **Bila HP tetap kewalahan, tingkat EIS diturunkan otomatis** (Kuat → Sedang → Ringan → Mati) dengan pemberitahuan.
- **Shutter/ISO tidak lagi diubah terus-menerus:** setiap perubahan exposure adalah permintaan baru ke kamera dan di sebagian HP membuat gambar berhenti sesaat. Kini hanya diubah bila selisih kecerahan berarti (±12 %) dan paling sering tiap 1,5 dtk. KLMCAM mengukur jeda frame setelah tiap perubahan: bila kamera tersendat, perubahan dijarangkan (6 dtk), dan bila tetap tersendat **shutter dikembalikan ke otomatis HP** dengan pemberitahuan.
- **Penerimaan di PC:** penyangga tayang 10 frame (dulu 6) dan aturan "tayangkan lebih awal" diperbaiki — pada 60 fps frame dulu sering ditayangkan menurut waktu tiba (patah-patah), bukan menurut jadwal. Frame kunci diminta lebih cepat setelah paket hilang (0,4 dtk, dulu 1 dtk) → gambar berhenti lebih singkat.
- **Diagnosis terlihat:** HP menampilkan "⚠ tersendat n×/mnt" bila kamera HP sendiri tersendat; panel KLMCAM di PC menampilkan itu dan "⏸ n× berhenti/mnt (paket Wi-Fi hilang)" bila gambar berhenti karena jaringan.

### Baru di v1.18.0-beta.19
Versi uji (beta): panel lengkap UTC Acara disusun ulang — **menu | editor | kolom kanan**. Kolom kanan berisi saklar grafis (Lower Third, Title, Running, Logo, Lokasi, Sosmed, Opening, Closing) di atas, lalu tampilan UTC di bawahnya yang mengecil mengikuti sisa tinggi panel (tetap utuh 16:9). Daftar nama input dan tombol OFF opening/closing tidak lagi ditampilkan di panel lengkap (OPENING/CLOSING yang sedang tayang diketuk lagi untuk berhenti). Tetap responsif dari layar kecil sampai lebar.

### Baru di v1.18.0-beta.18
Versi uji (beta): panel lengkap UTC Acara juga rapi di layar kecil/pendek (mis. laptop 1024×768): menu ikon tetap muat seluruhnya, OPENING/CLOSING/OFF tidak terpotong; tinggi panel minimal ±300 px saat ditarik.

### Baru di v1.18.0-beta.17
Versi uji (beta) + APK KLM HP baru.
- **Panel lengkap lebih lega:** monitor Preview/Program KLM sedikit lebih pendek saat panel lengkap terbuka, dan tinggi panel bisa ditarik lewat garis tipis di atas panel (klik 2× = ukuran bawaan; tersimpan).
- **UTC Acara — panel lengkap rapi & responsif:** tiga kolom mengisi lebar panel; pada panel pendek pratinjau dan tombol tayang (Lower Third, Title, Running, Logo, Lokasi, Sosmed, Opening/Closing/OFF) berdampingan sehingga semua tombol terlihat tanpa menggulir; menu kiri tetap muat seluruhnya (judul kelompok jadi garis pemisah di panel sangat pendek); tiap kolom digulir sendiri.
- **UTC Score — panel lengkap rapi & responsif:** kepala satu baris (olahraga · menu · status), **monitor program di kiri** (lebih kecil) dengan Grafis Cepat di bawahnya, **konsol skor di kanan** dengan angka & jam lebih ringkas sehingga tombol +GOL, MULAI, kartu, pergantian terlihat; kolom digulir sendiri, tidak lagi menumpuk di layar sempit. Tampilan HP & browser biasa tidak berubah.
- **UTC Score di aplikasi KLM HP:** kini dibuka di dalam aplikasi (seperti UTC Acara) dengan bilah atas ⬅ Menu dan ⟳ muat ulang — tidak lagi pindah ke browser.

### Baru di v1.18.0-beta.16
Versi uji (beta) + APK KLM HP baru.
- **Stabilisasi gambar KLMCAM (EIS)** — Mati / Ringan / Sedang (bawaan) / Kuat, diatur di HP atau dari panel KLMCAM di PC. Frame sedikit diperbesar (6/10/16 %) lalu digeser & diputar berlawanan arah goyangan. Gerak kamera diukur dari **giroskop HP** (halus, tidak tertipu orang yang bergerak); arah, sumbu, skala dan jeda giroskop terhadap gambar dikalibrasi otomatis dari gerak gambar ±2–5 detik setelah HP bergerak, jadi tidak bergantung pada merek HP, kamera depan/belakang, atau arah layar. Sebelum terkalibrasi (atau tanpa giroskop) dipakai gerak gambar. Diam di tripod: gambar tetap diam (tidak ada getar tambahan). **OIS** (stabilisasi optik) adalah lensa di dalam HP: bekerja otomatis di HP yang memilikinya dan tidak bisa diatur dari aplikasi web/WebView.
- **Shutter speed KLMCAM** — *Otomatis tepat* (bawaan): ±1/(2×fps) yang juga kelipatan kedip lampu → 30 fps: 1/50 (listrik 50 Hz) atau 1/60 (60 Hz); 60 fps: 1/100 atau 1/120. Gerak tampak natural (tidak patah-patah/strobo), tanpa garis/kedip lampu, dan fps tidak bisa turun karena shutter tidak pernah lebih lambat dari 1/fps. ISO diatur otomatis (titik tengah lebih berbobot); di tempat sangat terang shutter dipercepat. Pilihan lain: Bawaan HP (AE kamera + kunci FPS), 1/50 … 1/1000 (gerak cepat lebih tajam, perlu cahaya). Ada pilihan **listrik 50/60 Hz** (otomatis dari zona waktu) dan **kecerahan** −1…+1.
- Kunci FPS kini memakai shutter kelipatan kedip lampu (dulu 0,95/fps bisa menimbulkan garis lampu).
- Panel KLMCAM di PC menampilkan shutter/ISO & mode EIS dan bisa mengubah Stabil/Shutter dari PC.

### Baru di v1.18.0-beta.15
Versi uji (beta) + **APK KLM HP baru**.
- **Perbaikan fps KLMCAM kini sampai ke aplikasi HP.** Aplikasi KLM HP (APK) membawa salinan halaman kamera sendiri, sehingga perbaikan fps di beta.13/beta.14 (kunci FPS, format kamera sanggup fps pilihan, bitrate, zoom HP) belum ikut di HP yang memakai APK v1.17 — kamera tetap tertahan ±24 fps lalu turun di ruangan redup. APK ini (KLM-HP.apk di halaman rilis) memuat semuanya. Halaman kamera yang dibuka lewat browser dari alamat PC sudah otomatis terbaru.
- **Kunci FPS lebih tangguh:** bila kunci exposure tidak dipatuhi HP (fps tetap rendah ±8 detik), dipakai cara kedua: target kecerahan AE (EV) diturunkan bertahap hingga −2 agar kamera menaikkan ISO alih-alih memperlambat diri. Di ruangan sangat gelap kunci **tidak lagi dilepas** (gerakan mulus diutamakan), cukup diberi tahu. Bila HP sama sekali tidak mengizinkan exposure diatur, muncul pemberitahuan untuk menambah cahaya.
- **Update APK versi uji:** APK versi beta kini juga menawarkan APK beta yang lebih baru (APK versi stabil tetap hanya ditawari rilis stabil).

### Baru di v1.18.0-beta.14
Versi uji (beta).
- **KLMCAM kini mengikuti fps yang dipilih (30/60):**
  - Penyebab utama "mentok di fps rendah": Chrome/WebView di Android sengaja membiarkan kamera memperlambat diri di ruangan redup (rentang 8–30 fps) agar gambar terang. Kini bila fps kamera terukur jauh di bawah pilihan, **exposure dikunci ≤ 1/fps** dan kecerahan diatur otomatis lewat ISO → gerakan tetap mulus. Bisa dimatikan di Pengaturan KLMCAM di HP ("Kunci FPS saat cahaya redup").
  - Kamera dibuka dengan format yang **sanggup** fps pilihan (dulu hanya "diusahakan", HP sering memilih format 30 fps walau 60 dipilih).
  - Batas bitrate awal/minimum kini benar-benar dibaca HP (dulu ditaruh di tempat yang diabaikan) → gambar langsung lancar tanpa masa "pemanasan". 60 fps otomatis mendapat bitrate minimal 9 Mbps (1080p) / 6 Mbps (720p).
  - Panel KLMCAM menampilkan fps nyata / fps pilihan, ikon 🔒 bila fps dikunci, dan penyebab bila masih rendah (HP berat / WiFi lemah / kamera HP lambat).
- **UTC Acara: title, lokasi, opening/closing, panel lengkap & jendela panel tidak lagi kosong / macet.** Penyebabnya: Chromium hanya membuka 6 sambungan sekaligus ke satu alamat, dan setiap video yang diputar/dimuat di KLM memegang satu sambungan ke alamat KLM yang sama dengan panel UTC. Dengan beberapa video saja, permintaan panel (memuat, klik tampilkan title/lokasi/opening/closing) mengantre tanpa akhir. Kini video & suara opening/closing diputar dari alamat loopback tersendiri, dan sambungan event + monitor Preview panel juga memakai alamat sendiri.
  - Di uji otomatis dengan 6 video panjang diputar sekaligus + 7 grafis UTC tampil: panel tetap tersambung, title/lokasi/lower third tampil.

### Baru di v1.18.0-beta.13
Versi uji (beta).
- **KLMCAM jauh lebih mulus, tanpa bercak** (mesin video native):
  - Frame yang hilang di jaringan atau datang terlambat kini dikenali (nomor urut frame H.264) dan **tidak didekode** — itulah penyebab bercak/kotak-kotak. Mesin langsung meminta frame kunci baru ke HP, dan gambar terakhir yang bersih tetap tampil sampai frame kunci datang.
  - Frame ditayangkan menurut **cap waktu asli dari HP** dengan penyangga jitter adaptif yang sangat kecil (±12–120 ms, otomatis mengikuti kondisi WiFi) → gerakan rata, tidak patah-patah.
  - Frame dari HP kini dikirim **langsung** ke mesin native tanpa menunggu tampilan KLM yang sedang sibuk → jeda & tersendat berkurang.
- **Zoom KLMCAM diperbaiki:**
  - Slider zoom di KLM mengikuti rentang zoom lensa HP sebenarnya (atau 1–5× untuk zoom digital) dan selalu sama dengan HP — termasuk saat zoom dicubit di HP.
  - Perintah zoom beruntun dari slider tidak lagi membuat HP error / beralih sendiri ke zoom digital.
  - Zoom digital kini juga berlaku di monitor & rekaman mesin native (sebelumnya hanya di tampilan biasa).
- **Kartu daftar input native.** Gambar di kartu daftar input (semua jenis input yang didukung mesin native) kini digambar mesin native setiap frame — semulus Preview/Program — lengkap dengan nomor, label LIVE/PVW, ikon jenis, meter audio, dan progres video. Klik, Ctrl+klik, dobel klik, klik kanan, dan gulir tetap berfungsi. Seret untuk mengurutkan input dilakukan dari bagian judul kartu.
  - Pengaturan `nativeCards: false` mengembalikan kartu ke tampilan biasa bila diperlukan.

### Baru di v1.18.0-beta.12
Versi uji (beta).
- **Mesin video native Fase 9:**
  - **Transisi stinger native.** Video stinger diputar di halaman tersembunyi lalu gambarnya (termasuk transparansi WebM) langsung masuk GPU mesin native. Pergantian sumber tetap di titik cut, dan suara stinger tetap dari input stinger di mixer.
  - **Grid Preview native.** Banyak input sekaligus di monitor Preview — kotak, label nomor/nama, dan bingkai tally hijau/merah — digambar mesin native mengikuti ukuran panel Preview. Klik 1× / 2× pada kotak tetap berfungsi seperti biasa.
  - **Latar AI sepenuhnya native.** Model AI pendeteksi orang kini dijalankan langsung di GPU oleh mesin native (bukan lagi MediaPipe di KLM): deteksi orang, mask, bingkai otomatis mengikuti orang, dan "sembunyikan bila tak ada orang" semuanya di mesin native. Tidak ada lagi jeda menunggu mask pertama. Bila GPU tidak mendukung (Direct3D 11 compute), Latar AI otomatis kembali memakai MediaPipe seperti sebelumnya.
  - Miniatur input dan tampilan biasa (saat monitor tertutup menu/dialog) masih memakai MediaPipe di KLM.

### Baru di v1.18.0-beta.11
Versi uji (beta).
- **Web Browser native kini bisa diklik.** Tombol **🖱 Tampilkan/sembunyikan jendela (untuk klik)** di pengaturan input Web Browser membuka jendela "lihat & klik": isinya halaman yang sama dengan yang tampil di mixer. Klik, klik ganda, klik kanan, seret, gulir, ketik, salin/tempel (Ctrl+C/V/X/A/Z), tombol kembali/maju/muat ulang dan kolom alamat semuanya diteruskan ke halaman. Halaman tetap dirender offscreen di GPU — menutup jendela itu tidak menghentikan input. Tautan "buka di jendela baru" dibuka di halaman yang sama.
- **Mesin video native Fase 8:**
  - **Posisi & rotasi input** (geser, zoom, pangkas, isi/muat/rentang, rotasi) dan **rotasi kotak/layer** PiP/Virtual Set — klip sudut bulat kotak tetap tegak seperti di mesin biasa.
  - **Efek**: koreksi warna (kecerahan, kontras, saturasi, hue, gamma), chroma key (dengan spill) dan luma key dihitung di GPU native dengan rumus yang sama.
  - **Latar AI** (hapus, buramkan, ganti gambar, warna polos, bingkai otomatis mengikuti orang, sembunyikan bila tak ada orang): model segmentasi KLM tetap mendeteksi orang, tapi hanya mask kecilnya yang dikirim; penggabungan orang + latar dikerjakan GPU native.
  - **Transisi**: merge, wipe, wipe naik, slide, slide naik, fly, zoom, crosszoom, circle, barn door, cube, dip hitam/putih dan blur — otomatis maupun T-bar. Stinger masih jalur biasa.
  - **Overlay zoom** dan **FTB** (Fade To Black, di atas grafis UTC) kini native.
- Yang masih jalur biasa: transisi stinger dan mode grid.
- Bila sebuah fitur belum bisa native (mis. latar AI sebelum mask pertama siap), monitor otomatis memakai tampilan biasa tanpa kedip.

### Baru di v1.18.0-beta.10
Versi uji (beta).
- **Mesin video native Fase 7: Web Browser, Title Cepat, Virtual Set & overlay.**
  - **Web Browser**: saat mesin native menyala, halaman dirender offscreen di GPU (tanpa tangkap layar). Tekstur yang sama dipakai mesin native dan mixer, jadi lebih ringan. Catatan: dalam mode ini halaman tidak punya jendela untuk diklik — untuk berinteraksi, matikan mesin native lalu buat ulang input browser.
  - **Tangkap Layar jendela** (bukan seluruh layar) kini juga bisa native lewat Windows Graphics Capture.
  - **Title Cepat**: kanvas title dikirim ke mesin native setiap kali isinya berubah (termasuk saat animasi masuk/keluar).
  - **Virtual Set & kotak PiP** (input dengan layer): latar gaya/gambar/video, peredup, kotak berisi input lain dengan isi/muat/rentang, zoom, geser, pangkas, cermin, sudut bulat, bingkai, bayangan, transparansi, label nama, dan latar depan — semuanya disusun mesin native.
  - **Overlay** (saluran overlay 1–4) kini native dengan efek fade, cut, geser, geser-naik dan sapuan; efek zoom masih jalur biasa.
- Dengan ini hampir semua jenis input bisa tampil native dan ikut rekam/streaming native. Yang masih jalur biasa: rotasi layer/input, efek (chroma key, koreksi warna, latar AI), transisi selain fade/cut, overlay zoom, dan FTB.

### Baru di v1.18.0-beta.9
Versi uji (beta).
- **Mesin video native Fase 6 — semua jenis media:**
  - **Daftar putar**: item yang sedang tampil dan item berikutnya dibuka mesin native lebih dulu, jadi pergantian video/foto mulus.
  - **GIF bergerak**: dianimasikan mesin native (komposisi frame, jeda, cara buang frame dari metadata GIF).
  - **SVG**: dirender KLM sesuai resolusi output lalu dikirim sekali ke GPU.
  - **Sumber dari internet**: gambar dari URL diunduh sekali ke cache lalu dibuka native; Video dari URL dibuka langsung oleh Media Foundation; **Stream Masuk** (RTMP/SRT/RTSP/NDI lewat hub) ditampilkan mode langsung (frame tampil begitu siap, sambung ulang otomatis).
- **Audio sumber native**: suara file video, daftar putar, Stream Masuk, dan capture card/mic kamera USB kini didekode/ditangkap mesin native (Media Foundation) lalu masuk ke strip mixer KLM seperti biasa — fader, EQ, kompresor, mute, meter, VST tetap berlaku. Bila gagal, otomatis kembali ke jalur audio biasa.
- **Penyelarasan suara–gambar output** (Pengaturan → Performa → Mesin video native): geser −1000…+1000 ms. Positif = suara ditunda (berlaku untuk semua rekam/streaming); negatif = gambar ditunda (khusus output native). Penundaan suara per input tetap ada di Pengaturan audio input → Delay (sync).
- Web Browser, Title Cepat dan Virtual Set masih memakai jalur biasa.

### Baru di v1.18.0-beta.8
Versi uji (beta).
- **Mesin video native Fase 5: file video & gambar.** Input Video (MP4/MOV/MKV/AVI dan format lain yang didukung Windows) didekode mesin native di GPU (DXVA lewat Media Foundation) dan posisinya mengikuti pemutar KLM (putar, jeda, lompat, laju, loop, mark in/out). Suara video tetap dari KLM seperti biasa. Input Gambar (PNG/JPG/BMP/TIFF/WebP) dimuat lewat Windows Imaging Component langsung ke GPU; gambar sangat besar diperkecil ke 4096 px.
- File video & gambar dibuka mesin native sejak input ditambahkan, jadi sudah siap saat dipotong ke Program.
- Karena video & gambar kini didukung, **rekam & streaming native** bisa dipakai pada lebih banyak acara (kamera, KLMCAM H.264, layar, video, gambar, warna, grafis UTC). Daftar putar, GIF bergerak, SVG dan sumber dari internet masih memakai jalur biasa.

### Baru di v1.18.0-beta.7
Versi uji (beta).
- **Mesin video native Fase 4a: KLMCAM.** Video H.264 dari HP disalin langsung dari WebRTC (tanpa dekode ulang di halaman), lalu didekode mesin native di GPU (DXVA lewat Media Foundation, konversi warna D3D11 Video Processor). KLMCAM kini bisa tampil di monitor Preview/Program native dan ikut dalam output native. Jalur biasa tetap berjalan seperti sebelumnya. KLMCAM yang memakai codec selain H.264 tetap tampil biasa.
- **Mesin video native Fase 4b: output native.** Rekam (MP4 terfragmentasi, aman bila aplikasi/listrik mati) dan streaming (lewat ffmpeg tanpa encode ulang) kini bisa dikodekan langsung oleh mesin native dari Program native: H.264 lewat encoder hardware Windows (NVENC / QuickSync / AMF bila ada) dan AAC dari audio Program. Selama itu kanvas Program di halaman berhenti dicat sehingga beban CPU dan RAM turun.
- Output native dipakai otomatis bila semua input yang dipakai didukung mesin native (kamera USB / capture card, KLMCAM H.264, tangkap layar, warna, color bars, grafis UTC); bila tidak, rekam & streaming memakai jalur biasa seperti sebelumnya. Bila saat merekam/siaran native ada sumber yang tidak didukung masuk Program, muncul peringatan karena bagian itu tidak ikut terekam.
- Pilihan baru di Pengaturan → Performa → Mesin video native: "KLMCAM didekode mesin native" dan "Rekam & streaming lewat mesin native" (keduanya aktif bila mesin native menyala), beserta keterangan kenapa output native belum dipakai.

### Baru di v1.18.0-beta.6
Versi uji (beta).
- **Mesin video native Fase 3: kamera USB / capture card lewat Media Foundation.** Bila mesin video native menyala, input "Kamera / Capture Card" dibuka langsung oleh mesin native (dekode MJPG/NV12 dan konversi warna di GPU). Gambarnya tampil di monitor native dan dikirim ke mesin utama sebagai tekstur GPU bersama untuk Program, rekam, streaming dan output, tanpa salinan CPU. Perangkat hanya dibuka sekali walau dipakai beberapa input dengan pengaturan sama.
- Bila kamera tidak bisa dibuka lewat mesin native (tidak dikenali Media Foundation, dipakai aplikasi lain, GPU tidak mendukung tekstur bersama), input otomatis kembali ke jalur biasa. Suara capture card tetap lewat jalur audio biasa.
- Pilihan baru di Pengaturan → Performa → Mesin video native: "Kamera USB / capture card dibuka langsung oleh mesin native" (aktif bila mesin native menyala). KLMCAM masih lewat jalur WebRTC biasa.

### Baru di v1.18.0-beta.5
Versi uji (beta).
- **Mesin video native Fase 2: grafis UTC ON AIR di monitor Program.** Lower third, title, lokasi, sosmed, logo, opening/closing dan Scoreboard kini ikut digambar mesin native (Direct3D 11) di atas Program. Tekstur GPU lapisan grafis yang sama dikirim ke mesin native lewat handle bersama Windows, tanpa salinan CPU. Running text digulir langsung oleh mesin native, sama seperti di mesin utama. Bila zero-copy UTC mati (jalur CPU), monitor Program otomatis memakai tampilan biasa.
- Nyalakan di Pengaturan → Performa → Mesin video native (masih eksperimen, mati secara bawaan). Sumber kamera, KLMCAM, video, overlay dan efek masih memakai tampilan biasa.

### Baru di v1.18.0-beta.4
Versi uji (beta).
- **Mesin video native (Direct3D 11) — Fase 1, eksperimen, mati secara bawaan.** Nyalakan di Pengaturan → Performa → Mesin video native. Monitor Preview & Program digambar langsung oleh GPU (program terpisah `klm-engine.exe`, swapchain DirectX) di atas kanvas monitor, dan kanvas monitor biasa berhenti dicat selama itu. Fase 1 baru mendukung sumber Warna/Gradien, Color Bars dan Tangkap Layar (DXGI Desktop Duplication, tanpa salinan CPU), transisi Cut/Fade dan T-bar. Monitor yang menampilkan sumber lain (kamera, KLMCAM, video, grafis UTC ON AIR, overlay, efek), atau yang sedang tertutup menu/dialog, otomatis memakai tampilan biasa tanpa kedip. Rekam, streaming dan output tetap dari mesin utama.
- Perbaikan saluran update beta: rilis versi uji kini menyertakan `beta.yml`, sehingga KLM beta menemukan versi uji berikutnya lewat Periksa update.

### Baru di v1.18.0-beta.3
Versi uji (beta).
- **Perbaikan: KLMCAM dari HP di jaringan lain (mode internet) tidak tampil.** KLM mengirim perintah mulai kamera ke HP tanpa server STUN/TURN karena status "HP lewat internet" baru ditandai sesudahnya, sehingga sambungan video tidak pernah terbentuk. Kini status itu ditandai sejak HP pertama kali tersambung.
- **Layar Preview kini setajam Program:** Preview selalu dirender pada resolusi output penuh (sama dengan Program), juga di mode Hemat atau saat performa otomatis aktif, dan tidak lagi dijarangkan ke ±30 fps.
- **Monitor Preview & Program tidak bisa digulir lagi.** Saat panel UTC Acara terbuka, halaman tidak lagi bergulir. Panel mengisi sisa tinggi layar (isinya sendiri yang digulir). Di layar pendek monitor sedikit mengecil agar panel tetap cukup lega.

### Baru di v1.18.0-beta.2
Versi uji (beta).
- **Perbaikan: UTC Acara kosong setelah beberapa saat (hanya teks running text yang tampil).** Penyebabnya, satu gambar tanpa tekstur GPU yang muncul sesaat (misalnya saat grafis dilanjutkan setelah dijeda) langsung memindahkan grafis ke jalur cadangan CPU, dan jalur cadangan itu tidak menyiapkan ulang tekstur gambarnya sehingga kosong. Kini KLM baru pindah jalur bila tekstur GPU benar-benar tidak tersedia terus-menerus (≥ 30 gambar, > 3 detik), dan jalur cadangan selalu menyiapkan teksturnya dari awal. Uji otomatis kini memaksa pindah jalur di tengah siaran dan memastikan grafis tetap tampil.
- Grafis yang dijeda lalu dilanjutkan langsung tampil lagi (frame terakhir disimpan, gambar baru selalu diminta).
- Perbaikan: performa otomatis tidak lagi menurunkan resolusi/fps sendiri tepat setelah KLM dibuka atau sebelum ada input.
- Log diagnosis grafis UTC: `%APPDATA%\KLM Mix\config\klm-utc.log`.
- Catatan rilis di popup update kini tampil lengkap.

### Baru di v1.18.0-beta.1
Versi uji (beta). Hanya diterima KLM yang mencentang **Pengaturan → Tentang → Ikut versi uji (beta)**.
- **UTC Acara zero-copy GPU.** Grafis UTC dirender langsung ke tekstur GPU bersama (D3D11) dan dikirim ke mixer tanpa disalin ke CPU. Mixer menggambarnya langsung ke Program sebagai VideoFrame. Bila GPU / driver tidak mendukung, KLM otomatis kembali ke jalur lama (grafis tetap tampil). Bisa dimatikan di Pengaturan → Performa → Grafis UTC (GPU).
- **Tangkap Layar / Jendela memakai Windows Graphics Capture** (API native Windows 10 1903+), untuk layar maupun jendela, dengan cadangan otomatis ke DXGI/GDI.
- Mesin aplikasi diperbarui ke Electron 43 (Chromium baru, perbaikan keamanan, dukungan tekstur bersama).
- Opsi baru **Ikut versi uji (beta)** di Pengaturan → Tentang.

### Baru di v1.17.4
- **Daftar input semulus Program.** Kartu input yang sedang tampil di Preview atau Program (UTC Acara, title, layer, gabungan) kini menyalin hasil gambar mixer setiap frame (1 salinan GPU, tanpa menggambar ulang). Hasilnya 60 fps saat output 60 fps; dulu maksimal 30 fps. Kamera, KLMCAM, layar, dan video yang diputar tetap tampil langsung dari stream-nya. Mode Hemat tetap memakai jadwal hemat.

### Baru di v1.17.3
- **Preview kini sama tajamnya dengan Program.** Preview digambar pada resolusi output penuh dengan jalur gambar yang sama persis dengan Program. Teks kecil di grafis UTC (alamat web, nama kecil) setajam di Program. Di mode Hemat (PC lemah), Preview tetap mengikuti ukuran tampil agar ringan, dan diperkecil dengan halus.
- Popup update kini menampilkan catatan rilis lengkap (sebelumnya kadang hanya judul versi).
- Sudah diuji langsung di PC: update dari dalam aplikasi berjalan (v1.17.0 → v1.17.2, terpasang dan terbuka sendiri). Panel UTC Acara (di dalam KLM maupun di jendela sendiri) tetap merespons dengan 6 grafis tampil sekaligus.

### Baru di v1.17.2
- **UTC Acara tidak lagi macet / diam saat diklik.** Penyebabnya: tiap grafis (lower third, running text, logo, lokasi, sosmed, …) memegang satu sambungan ke alamat KLM yang sama, sedangkan Chromium hanya membuka 6 sambungan sekaligus per alamat. Saat ±5 grafis tampil, klik di panel lengkap, jendela panel, dan tombol UTC di KLM mengantre tanpa batas (awal bisa, lalu diam; panel setengah kosong). Kini tiap grafis memakai alamat lokal sendiri (klm-lt.localhost, dst.) sehingga panel selalu merespons.
- **Preview setajam Program.** Resolusi Preview kini mengikuti ukuran tampil × skala layar Windows (125/150%), sampai resolusi output. Dulu Preview hanya setengah resolusi lalu diperbesar sehingga tampak buram.

### Baru di v1.17.1
- **Tampilan input lebih mulus.** Kamera, KLMCAM, capture, dan video yang tampil apa adanya (tanpa efek/crop/layer) di Preview dan Program kini ditampilkan langsung dari stream-nya, sehingga semulus kamera aslinya. Saat ada transisi, overlay, atau grafis UTC, monitor otomatis kembali ke gambar mixer.
- Preview digambar setiap frame (dulu hanya 30 fps saat output 50/60 fps). Thumbnail yang bergerak (title, UTC, video) kembali 30 fps (dulu sering turun ke ±15–20 fps). Multiview digambar tiap frame sampai 30 fps. Monitor di panel UTC mengikuti fps KLM.
- Pengaman: di PC tanpa akselerasi GPU, atau bila fps turun, monitor otomatis memakai gambar mixer.
- **KLMCAM: kualitas PC & HP selalu sama.** Kualitas yang diubah di PC tersimpan juga di HP. Kualitas yang diubah di HP ikut mengubah input KLMCAM di PC. Kualitas yang diatur di PC saat HP belum tersambung dipakai begitu HP tersambung. Pergantian resolusi kini membuka ulang kamera agar benar-benar berubah.
- **KLMCAM: kamera depan/belakang andal.** Kamera lama dilepas dulu sebelum kamera lain dibuka (banyak HP Android tidak bisa membuka dua kamera sekaligus). Kamera dipilih dengan pasti (bukan sekadar "disarankan"). Ketukan beruntun diabaikan sampai kamera siap. Bila gagal, kembali ke kamera semula dengan pesan. Panel PC menampilkan kamera yang sedang aktif (tombol "Ke depan / Ke belakang").
- **UTC Acara: panel lengkap & jendela tidak lagi kosong tanpa keterangan.** Panel yang sempat dimuat dalam keadaan terkunci atau gagal dimuat kini dimuat ulang otomatis (juga setelah lisensi diaktifkan). Bila halaman panel mengalami galat, pesan galat ditampilkan dengan tombol Muat ulang. Gangguan sesaat saat memeriksa lisensi tidak lagi mengunci fitur.

### Baru di v1.17.0
- **Update di dalam aplikasi.** KLM memeriksa versi baru sendiri (saat dibuka dan tiap 6 jam). Bila ada, muncul popup **Update KLM tersedia** dengan catatan rilis dan tombol **Update sekarang** / **Nanti**.
- **Update sekarang** mengunduh di latar belakang (KLM tetap bisa dipakai), lalu **Pasang & buka ulang** menutup KLM dengan aman (simpan preset, rekaman/streaming diakhiri dengan benar), memasang tanpa jendela installer, dan membuka KLM kembali. Tidak perlu lagi mengunduh dan menjalankan installer sendiri.
- Periksa manual: **Bantuan → ⬆ Periksa update** atau **Pengaturan → Tentang** (ada pilihan mematikan pemeriksaan otomatis). Versi portable diarahkan ke unduhan versi portable terbaru.
- **Aplikasi HP (APK) juga memberi tahu update**: saat dibuka, KLM HP memeriksa rilis terbaru; bila ada muncul popup **Update sekarang / Nanti**. APK diunduh di dalam aplikasi (dengan progres) lalu penginstal Android terbuka. APK kini selalu ditandatangani kunci yang sama dan nomor versinya mengikuti KLM, sehingga bisa dipasang menimpa versi lama.
- Rilis (installer PC, `latest.yml`, APK) diterbitkan ke repo publik **klmthebest10/klm-releases**, sehingga repo kode boleh dijadikan privat tanpa memutus update.
- Panduan merilis versi baru: [docs/UPDATE.md](docs/UPDATE.md).

### Baru di v1.16.0
- **Nama baru: KLM — Kinetic Live Mixer**, dengan **logo antena siaran** baru (menara pemancar, lampu suar koral, gelombang sinyal hijau limau→tosca di latar teal tinta). Ikon Windows (.ico multi-ukuran), Android, PWA HP, dan logo di dalam aplikasi ikut diganti. Pengaturan, preset, dan lisensi dari versi sebelumnya tetap terbaca (folder data lama tetap dipakai).
- **KLM API**: API milik KLM tidak lagi memakai nama/format merek lain. Status XML kini `<klm>…</klm>`; nama fungsi (Cut, Fade, OverlayInput1In, …) tetap sama sehingga tombol Stream Deck/Companion berbasis HTTP tetap jalan.
- **Kebijakan lisensi baru**: tanpa lisensi KLM berjalan normal **tanpa watermark**; yang terkunci hanya **UTC Acara, UTC Score, Mirroring HP, dan KLMCAM** (di aplikasi maupun halaman HP/browser). Klik fitur terkunci → dialog lisensi.
- **Lisensi seumur hidup yang tahan install ulang Windows**: Device ID kini diambil dari UUID perangkat keras (SMBIOS motherboard), bukan dari instalasi Windows. Setelah install ulang, cukup masukkan kunci lisensi yang sama.
- **Signing installer**: pipeline CI siap menandatangani `KLM.exe` dan installer dengan SSL.com eSigner atau sertifikat .pfx (lihat [docs/SIGNING.md](docs/SIGNING.md)).

### Baru di v1.15.0
- **Lisensi per perangkat (offline).** Tiap komputer punya Device ID (`KLM-XXXX-XXXX-XXXX-XXXX`); penjual membuat kunci lisensi bertanda tangan (ECDSA P-256) untuk Device ID itu. Tanpa lisensi KLM berjalan dalam **mode DEMO** (semua fitur jalan, Program diberi watermark). Aktivasi di **Bantuan → 🔑 Lisensi**, **Pengaturan → Lisensi**, atau klik tanda **DEMO** di bar atas. Alat penjual: `tools/license/pembuat-lisensi.html` (offline) dan `tools/license/klm-license.js`. Panduan: [docs/LISENSI.md](docs/LISENSI.md).
- Perbaikan: fungsi API `StartCountdown` / `PauseCountdown` / `StopCountdown` tidak lagi error bila diarahkan ke input yang bukan Title.

### Baru di v1.14.13
- **Panel lengkap UTC Acara tampil normal lagi.** Sejak v1.14.6 panel terjepit di bawah monitor (di PC sebagian isi terpotong, di HP/APK hanya ±50 px sehingga panel seolah hilang). Kini panel selalu mendapat tinggi cukup dan monitor Preview/Program tetap ukuran penuh; bila layar kurang tinggi halaman cukup digulir.
- **Jendela sendiri UTC Acara dikembalikan seperti semula**: tombol mengambang KLM kembali ada, tombol tambahan "UTC ON AIR" di header dihapus, daftar input kembali "INPUT n + nama".
- Perubahan yang tidak diminta dibatalkan: tampilan monitor di HP (v1.14.9), tampilan monitor panel UTC di HP (v1.14.10), dan pembungkusan teks placeholder (v1.14.8). Yang tetap: label nama di atas monitor Preview/Program panel UTC dihapus, label PREVIEW/PROGRAM KLM Remote di luar bingkai, dan grafis UTC ringan (v1.14.12).

### Baru di v1.14.12
- **Grafis UTC Acara ringan walau banyak grafis + efek cahaya + animasi menyala bersamaan — tanpa mengurangi efeknya.**
  - Tiap grafis (lower third, title, lokasi, sosmed, opening/closing, running text, logo) kini dirender di **lapisan offscreen sendiri**. Sebelumnya lower third/title/lokasi/sosmed berbagi satu lapisan sehingga area yang berubah digabung jadi kotak besar tiap frame (salinan, IPC, upload tekstur, dan gambar ke Program ikut besar). Sekarang tiap lapisan hanya mengirim area kecilnya sendiri, dan lapisan yang tidak tampil tidak dirender.
  - Efek cahaya diubah cara menggambarnya, bukan dihapus: pendar, sinar dari belakang, bintang berkelip, cahaya tepi, teks berkilau, dan goyang pin kini bergerak dalam langkah halus (±12–30 pembaruan/dtk, perubahan per langkah di bawah 1 px / 5% opasitas) sehingga tidak memaksa komposisi ulang 60×/dtk. Sinar dari belakang di-"bake" sekali ke gambar (tanpa gradien kerucut + masker tiap frame). Kilau menyapu dan animasi masuk/keluar tetap penuh.
  - Uji (tanpa GPU, satu grafis dengan efek cahaya): beban komposisi turun sekitar 3–5× per efek (pendar 1979→423 ms, sinar 1912→380 ms, bintang 836→246 ms, tepi 1358→668 ms per 3 dtk); lima grafis bersamaan dalam lapisan terpisah ±3,3× lebih ringan dari satu lapisan gabungan.

### Baru di v1.14.11
- **KLM Remote (halaman remote di HP/APK): tulisan PREVIEW & PROGRAM dipindah ke luar bingkai monitor**, di atas gambar. Bingkai hanya berisi gambar.

### Baru di v1.14.10
- **Nama input di daftar input UTC Acara kembali tampil** (nomor + nama). Keterangan nama hanya dihilangkan dari dalam layout monitor Preview & Program UTC Acara.
- **HP / APK: tulisan PREVIEW & PROGRAM di panel UTC Acara juga dipindah ke luar bingkai monitor**, sama seperti monitor utama KLM (v1.14.9).

### Baru di v1.14.9
- **HP / APK Android: label PREVIEW & PROGRAM dipindah ke luar bingkai monitor** (di atas gambar), sehingga bingkai hanya berisi gambar.

### Baru di v1.14.8
- **Keterangan nama input dihapus dari panel lengkap UTC Acara**: label "2. …" di atas monitor Preview/Program dan caption nama di kartu input bawah kini hanya menampilkan nomor. Nama tetap muncul sebagai tooltip.
- **Panel jendela sendiri UTC Acara (`/utc`) dirapikan**: tombol **UTC ON AIR** kini ada di header, dan bingkai floating KLM tidak lagi tampil di atas panel bila dibuka dari KLM. Teks placeholder lower third kini turun baris (word-wrap) agar tidak terpotong.

### Baru di v1.14.7
- **Popup 'Pulihkan sesi terakhir' saat membuka aplikasi dihapus.** Pemulihan manual tetap tersedia lewat menu Preset → Pulihkan sesi terakhir. Pemulihan otomatis setelah gangguan tidak berubah.

### Baru di v1.14.6
- **Panel UTC Acara / UTC Score tidak lagi mengecilkan monitor**: saat panel lengkap UTC dibuka, ukuran bingkai Preview & Program tetap. Panel UTC boleh berdekatan dengan bingkai monitor.

### Baru di v1.14.5
- **Monitor mengikuti resolusi output tanpa ruang kosong hitam**: bingkai Preview & Program kini memakai rasio output (16:9, 4:3, 9:16, dll.) dan kanvasnya mengisi bingkai tepat. Lebar bingkai menyesuaikan panel dan tinggi stage. Header monitor menyusut otomatis bila bingkai sempit (output vertikal / layar kecil), sehingga tombolnya tidak terpotong.
- **Input tidak dipotong**: thumbnail kartu tetap 16:9 agar daftar input rapi, gambar di dalamnya dibuat muat (letterbox). Salinan Preview/Program ke thumbnail tidak lagi ditarik paksa.
- **Ringan untuk laptop lemah**: Program (kanvas 1080p) hanya digambar ulang saat isinya berubah atau output/rekam aktif, sehingga Program diam (mis. warna) tidak dicat ulang 30×/detik hanya karena Preview bergerak. Kanvas Preview memakai ukuran tampilnya, bukan 960 px tetap. Performa otomatis menurunkan output ke 720p lebih cepat (±4 detik tertinggal), lalu 30 fps, lalu 540p bila masih berat.
- Hasil uji (Chrome tanpa GPU, CPU diperlambat 4× untuk meniru laptop lemah, 1366×768): saat sumber diam, *long task* turun dari ±34 menjadi ±5 dalam 6 detik. Sumber kamera di Preview masih dibatasi konversi video di CPU, jadi perlu uji di laptop sungguhan.

### Baru di v1.14.4
- **KLMCAM bisa zoom di APK Android**: aplikasi Android (WebView) tidak memberi akses zoom kamera, sehingga slider zoom sebelumnya mati. Kini bila zoom hardware tidak tersedia, KLMCAM memakai **zoom digital** 1–5×: pratinjau di HP ikut membesar, PC memotong gambar KLMCAM (Program, Preview, thumbnail, Latar AI, chroma ikut) tanpa beban tambahan di HP. Bisa digeser dengan slider, **cubit dua jari** di layar HP, atau dari slider zoom di pengaturan input di PC. Di HP/peramban yang mendukung zoom hardware, zoom optik tetap dipakai

### Baru di v1.14.3
- **Preview tidak patah-patah lagi**: monitor Preview kini digambar setiap frame di semua mode (sebelumnya mode Hemat hanya ±15 fps, dan performa otomatis bisa menurunkannya ke ±10 fps lalu tersimpan permanen). Beban diturunkan dengan cara lain: Preview = Program cukup menyalin Program, resolusi Preview = ukuran tampilnya, performa otomatis menurunkan thumbnail/resolusi — bukan kelancaran. Nilai lama yang terlanjur tersimpan dibersihkan otomatis

### Baru di v1.14.2
- **Preview memenuhi panel**: tanpa grid, monitor Preview (dan Program) kini membesar memenuhi panelnya dengan rasio output yang benar — sebelumnya tertahan di resolusi preview sehingga tampil kecil di layar besar; resolusi Preview ikut naik agar tetap tajam (mode Hemat tetap ringan)
- **Grid Preview memakai seluruh lebar**: kanvas grid mengikuti bentuk panel, kotak-kotak dibagi rata memenuhi lebar & tinggi Preview, jumlah kolom dipilih otomatis (panel lebar → lebih banyak kolom); klik/dobel-klik kotak tetap tepat

### Baru di v1.14.1
- **Daftar input mulus**: kartu input tidak lagi dibangun ulang setiap ada perubahan (tambah/hapus/ganti nama/urutan) — thumbnail live kamera/KLMCAM/video tetap berjalan tanpa kedip; thumbnail live muncul setelah frame pertama siap & frame terakhir dipertahankan saat berhenti (tanpa layar hitam); kartu gabungan (layer/virtual set) digambar dengan jadwal tetap dan memakai ulang hasil Preview/Program bila sedang tampil; efek blur di atas video dihapus, meter audio kartu ±25 fps

### Baru di v1.14
- **Suara iPhone ikut** (AirPlay): suara dari iPhone/iPad/Mac (AAC-ELD saat mirroring, AAC/ALAC saat AirPlay audio) didekode di PC dan masuk ke strip audio input — bisa diatur volume, EQ, kompresor, A/V sync seperti input lain
- **Firewall otomatis**: KLM memeriksa Windows Firewall untuk penerima AirPlay; bila belum diizinkan atau terblokir, izin diminta sekali (jendela UAC) — juga di versi portable; tombol *Izinkan di firewall* bila dibatalkan
- **Tidak terhalang WiFi tamu/kantor**: penerima AirPlay kini diumumkan di **semua jaringan PC sekaligus** (WiFi, LAN, **Hotspot Seluler PC**) dan mengikuti bila jaringan berubah. WiFi memblokir antar-perangkat? Nyalakan Hotspot Seluler PC (tombol langsung di panel) dan sambungkan iPhone ke situ, atau sambungkan PC ke Hotspot Pribadi iPhone
- **Suara HP di mode Miracast** + opsi baru di Tangkap Layar/Jendela: **suara PC tanpa suara KLM** (Windows 10 versi 2004+), jadi tidak ada gema/umpan balik walau monitor audio menyala

### Baru di v1.13
- **iPhone / iPad / Mac mirroring tanpa aplikasi** (Tambah Input → Mirroring HP / iPhone → *iPhone / iPad / Mac — AirPlay*): KLM punya **penerima AirPlay bawaan** — di iPhone cukup buka **Pusat Kontrol → Pencerminan Layar → "KLM"** (nama bisa diganti). Tanpa internet: iPhone & PC cukup satu WiFi atau PC tersambung ke hotspot iPhone. Video didekode WebCodecs seperti mirroring Android; ukuran/rotasi mengikuti; bila halaman disambung ulang gambar langsung kembali (frame sejak frame kunci terakhir disimpan). Suara iPhone belum ikut. Penerima hanya menyala selama ada input AirPlay. Installer menambahkan izin Windows Firewall untuk penerima ini (versi portable: izinkan saat ditanya)
- **Android tanpa aplikasi — Miracast** (mode ketiga di dialog yang sama): panduan langkah demi langkah memakai fitur bawaan Windows *Tampilan Nirkabel / Proyeksikan ke PC ini* (tombol langsung ke halaman pengaturannya) + fitur Cast / Smart View di HP, lalu **jendela Miracast dicari otomatis** dan ditangkap sebagai input
- Mirroring lewat aplikasi KLM (.apk) tetap ada dan tetap pilihan paling halus untuk Android
- Komponen penerima AirPlay (`klm-airplay.exe`) adalah program terpisah berlisensi GPL-3.0 berbasis pustaka [UxPlay](https://github.com/FDH2/UxPlay); kode sumber & cara membangun di `native/airplay/`

### Baru di v1.12
- **Latar AI — deteksi orang tanpa green screen** (⚙ input KLMCAM / kamera / tamu / video → tab *Latar AI*): **hapus latar** (transparan), **buramkan**, **ganti gambar**, atau **warna polos** secara realtime; indikator *orang terdeteksi*; **bingkai otomatis mengikuti orang**; sembunyikan input bila tidak ada orang; kelembutan & keketatan tepi. Berjalan di PC **tanpa internet** (model MediaPipe Selfie Segmenter + mesin WASM/GPU ikut terpasang). **Chroma Key tetap ada** dan bisa digabung
- **Input baru: Mirroring HP** (Tambah Input → Mirroring HP → **scan QR**): layar HP Android tampil langsung di KLM. Aplikasi KLM (.apk) merekam layar dengan encoder H.264 hardware dan mengirim langsung lewat WiFi / hotspot / USB tethering (**tanpa internet**); PC mendekode dengan WebCodecs dan antrean sependek mungkin. Pilihan 960 / 1280 / 1920, 30 / 60 fps, 4–20 Mbps; rotasi layar diikuti; sambung ulang otomatis. Scan QR dari dalam aplikasi atau dengan kamera bawaan HP (tautan `klmmix://`)

### Baru di v1.11
- **Daftar input tidak lagi patah-patah saat kamera dipakai di input lain**: kartu input gabungan (Virtual Set / layer berisi kamera, KLMCAM, video) kini digambar 16–30 fps walau Program sedang diam; kamera yang sama dipakai di dua input berbagi satu stream (perangkat tidak dibuka dua kali)
- **KLMCAM lewat internet** (panel KLMCAM → *HP di jaringan lain*): HP di WiFi lain / hotspot / data seluler bisa jadi kamera dengan **kode internet** atau scan QR. Proses penyambungan lewat NetLink (terenkripsi AES dengan kode itu, beberapa jalur sekaligus); video & suara tetap langsung HP → PC (WebRTC + STUN). Untuk jaringan yang memblokir sambungan langsung tersedia kolom server TURN
- **KLMCAM lebih mulus & tahan gangguan**: penyangga video nol di LAN, pemulihan jalur otomatis saat sinyal sempat hilang (ICE restart dari HP, sambung ulang dari PC), bitrate otomatis turun saat jaringan berat lalu pulih sendiri, info jeda (ms) & paket hilang di panel
- **Super ringan**: perangkat lemah (≤ 4 inti CPU / ≤ 4 GB RAM) otomatis memakai mode Hemat saat pertama dibuka; **performa otomatis** menurunkan beban bertahap bila frame rate nyata tertinggal (tampilan ringan tanpa blur/bayangan → monitor Preview diperkecil → 30 fps → 720p; tidak mengubah output saat sedang rekam/live)
- **Responsif**: tata letak menyesuaikan 1366×768, 1280×720, 1024×768 hingga jendela sempit ±820 px (Preview & Program berdampingan, transisi jadi baris, panel samping pindah ke bawah); kontrol transisi tidak pernah terpotong; ukuran jendela minimum diturunkan
- **Stabil**: bila tampilan macet/berhenti, aplikasi memuat ulang sendiri dan memulihkan sesi terakhir; kamera USB yang tercabut/direbut aplikasi lain disambung ulang otomatis; menghapus input tidak lagi menghapus kotak Virtual Set (kotaknya dikosongkan)

### Baru di v1.10
- **Buka & tutup yang rapi**: layar pembuka tersendiri (tanda K dengan dua cincin sinyal) menampilkan tahap penyiapan yang sebenarnya — audio, video, grafis UTC, ruang kendali, jaringan — lalu jendela utama muncul sekaligus dalam keadaan siap dengan pudar halus. Saat menutup: dialog bermerek (Simpan preset & keluar / Keluar tanpa menyimpan / Batal), kemudian urutan penutupan yang **ditunggu sampai tuntas** — file rekaman diselesaikan, live diakhiri, SRT ditutup, pengaturan plugin & sesi disimpan, kamera dilepas — baru aplikasi keluar
- **Penyusun tata letak visual** (⚙ input → tab *Tata letak*): seret kotak, ubah ukuran dari sudut/sisi (Shift = jaga rasio), roda mouse = besar/kecil, magnet ke tepi/tengah/kotak lain, panah = geser halus. Mode **Isi** (klik ganda / Tab): geser, zoom in/out, pangkas, putar, cermin gambar di dalam kotak tanpa mengubah input aslinya. **Input dasar** (input yang sedang diatur) juga bisa digeser/zoom/pangkas langsung. Gaya per kotak: bingkai, sudut bulat, bayangan, transparansi, warna dasar, label nama. Hingga 32 kotak, susun rapi otomatis, gandakan, atur urutan
- **Virtual Set multi kamera** (Tambah Input → Virtual Set): 21 template 1–16 kamera (sejajar, panel, utama + samping, grid, materi + presenter, HP berdiri), latar **gaya bawaan / warna / gambar / video loop** + bingkai PNG di depan, kotak kamera bisa ditambah sebanyak yang diinginkan dan diisi otomatis dengan kamera yang ada. Susunan buatan sendiri bisa **disimpan sebagai template**, diekspor & diimpor

### Baru di v1.9
- **Panel samping UTC Acara: klik = tampil, klik lagi = sembunyi** — berlaku untuk item Lower Third, Title, Lokasi, Sosmed (item yang sedang tampil diberi tanda merah **TAMPIL**; klik item lain = langsung ganti) serta tombol Opening/Closing
- **Tab Live — live ke banyak akun sekaligus**: simpan akun **YouTube, Facebook, TikTok, Instagram** dan RTMP/SRT lain (Twitch, Kick, server sendiri), **lebih dari satu akun per platform**; centang akun mana yang ikut live, lalu satu tombol *Mulai live* (satu encode dikirim ke semua tujuan; bila satu tujuan gagal, yang lain tetap jalan, status per akun LIVE/gagal)
  - **Judul, deskripsi, thumbnail** (pilih gambar atau ambil dari Program, otomatis 1280×720) & privasi YouTube diisi sekali di panel Live
  - **Mode otomatis (API)**: YouTube — siaran baru dibuat tiap live dengan judul, deskripsi, thumbnail & privasi, mulai/berakhir otomatis (masuk dengan Google; butuh Client ID gratis dari Google Cloud, panduan di dialog akun). Facebook — video live baru dengan judul & deskripsi (Page access token). Kredensial disimpan terenkripsi di PC
  - TikTok & Instagram tidak menyediakan API publik → isi server + stream key (kolom cepat langsung di kartu akun karena key berubah tiap live), judul disalin ke halaman live mereka (tombol *Salin judul / deskripsi*, *Simpan thumbnail*, *Buka halaman live*)
  - Tujuan lama di Pengaturan → Streaming otomatis dipindah menjadi akun
- Perbaikan: status bitrate streaming kini tampil juga saat multi-tujuan / mode copy; teks "null" yang muncul di header Preview hilang

### Baru di v1.8
- **Host plugin VST asli (VST3 & VST2, 64-bit)**: dialog Efek audio → *Plugin terpasang di PC* → **Pasang**. Plugin berjalan di dalam KLM, **tampilan/editor asli plugin** langsung terbuka (tombol *Editor* untuk membuka lagi), bisa juga diatur lewat daftar parameter. Pengaturan plugin (state) ikut tersimpan di preset & dipulihkan saat dibuka lagi
  - Setiap plugin berjalan di **proses terpisah** (`klm-vsthost.exe`): bila plugin crash, KLM tetap jalan dan suara asli diteruskan; tombol *Muat ulang* menjalankannya kembali dengan pengaturan terakhir
  - Latensi ±21 ms (blok 256 × 4 @48 kHz), otomatis bertambah bila PC sedang sibuk agar suara tidak putus-putus; suara kering ikut ditunda sehingga slider **Mix** bersih (tanpa efek "comb")
  - Plugin 32-bit dan CLAP ditandai (belum didukung) — untuk itu tetap tersedia tombol padanan efek bawaan
- **Dialog simpan saat menutup aplikasi**: muncul dialog **Simpan / Jangan simpan / Batal**. *Simpan* menulis ke **preset yang sedang dimuat**, atau membuat **preset baru** (pilih nama & lokasi) bila belum ada; batal memilih file = aplikasi tetap terbuka. Dialog juga memberi tahu bila ada perubahan yang belum disimpan dan rekaman/streaming yang sedang berjalan. Nama preset tampil di judul jendela; menu *Proyek* kini *Preset*
- **Buka aplikasi lebih cepat**: jendela & layar pembuka tampil seketika (tidak menunggu server), CSS di-inline dan ±25 skrip digabung menjadi satu bundle yang dijalankan setelah layar pembuka tergambar (±27 → 3 permintaan; pada PC lambat siap ±20% lebih cepat)

### Baru di v1.7
- **Daftar input mulus total**: kamera, KLMCAM, layar **dan video yang sedang diputar** tampil sebagai thumbnail live yang digambar langsung oleh GPU (frame rate asli, tidak ikut beban mixer); sumber kanvas (title, jam, grafis) diperbarui sampai 30 fps; meter audio & progres video memakai transform (tanpa hitung ulang tata letak); tombol kartu hanya dibuat ulang bila statusnya berubah
- **Grid Preview**: tombol ⊞ di monitor Preview menampilkan banyak input sekaligus (pilih sendiri lewat **+ Input**, atau klik kanan input → *Tambah ke grid Preview*). **Klik 1×** = pilih ke Preview, **klik 2×** = pilih + zoom satu layar penuh (klik 2× lagi / Esc / tombol *Kembali ke grid*), Ctrl+klik = Cut
- **Shortcut lebih mudah**: saat menambah shortcut, pilih **input dari daftar nama** dan isi **lama transisi (ms)**; kolom nilai muncul hanya untuk fungsi yang memakainya; fungsi yang sering dipakai di urutan atas
- **Deteksi plugin audio terpasang di PC** (VST3, VST2, CLAP; folder standar Windows, folder dari registri, dan folder tambahan) di dialog Efek audio → *Plugin terpasang di PC*: cari, lihat vendor/kategori, dan **＋ tambahkan padanan efek bawaan** (ditandai ≈ nama plugin). Host VST & kabel virtual yang terpasang (Light Host, Cantabile, Voicemeeter, VB-CABLE, Equalizer APO…) ikut terdeteksi untuk merutekan audio ke plugin aslinya
- **Panel samping tertata & responsif**: kepala panel tetap di atas (nama, ON AIR, panel lengkap), bagian bisa dilipat (diingat), 1–3 kolom menyesuaikan lebar panel, tab panel satu baris (label otomatis jadi ikon saat sempit) — UTC Acara, UTC Score, KLMCAM

### Baru di v1.6
- **UTC Acara & UTC Score terpisah dan hadir lewat input** (menu **Input** → *UTC Acara* / *UTC Score*, juga *KLMCAM*). Tanpa inputnya tidak ada yang dirender — aplikasi tetap ringan
- **Panel samping otomatis**: setelah input ditambahkan, tab **UTC Acara / UTC Score / KLMCAM** muncul & terbuka di panel kanan (juga saat inputnya dipilih ke Preview) berisi tombol cepat yang relevan:
  - UTC Acara: ON AIR, jenis acara, tampil/sembunyi tiap grafis, opening/closing, daftar lower third/title/lokasi/sosmed, **editor running text** (simpan & tampilkan), preset
  - UTC Score: ON AIR, skor ± (basket +2/+3), jam mulai/jeda/reset/±1 dtk, babak/set, foul, kartu, timeout, ganti pemain, servis, shot clock, popup gol/skor, lower/ticker, tukar sisi, undo, cabang olahraga
  - KLMCAM: PVW/CUT, balik kamera, senter, fokus, zoom, kualitas, sambung ulang, QR sambung HP
- **Panel lengkap** tetap tersedia untuk atur, edit, simpan, tambah & ubah (klik ganda input / klik kanan → Panel lengkap / F9)
- **Running text: judul + banyak baris** — tiap pesan punya judul (tampil sebagai label berwarna aksen) dan isi boleh banyak baris (tiap baris berjalan berurutan); ikut mode gulir native yang mulus
- **Fitur KLM di dalam UTC Acara & UTC Score** (tombol *KLM* di pojok panel, juga di jendela terpisah & HP): status Program/Preview, ON AIR, CUT/AUTO/FTB, Rekam/Live, tanda overlay & SRT, monitor Program mini, "Jadikan input KLM"
- **Buka aplikasi lebih cepat**: renderer grafis dinyalakan bertahap hanya untuk grafis yang tampil, panel scoreboard disiapkan setelah aplikasi siap, cache kompilasi skrip, ukuran aplikasi lebih kecil (modul NDI hanya untuk Windows x64)
- API baru: `ScoreOnAir`, `ScoreOnAirOn/Off`, `ScoreAddInput`, `UTCAddInput`; perintah UTC `tkset` (ganti pesan running text)

### Baru di v1.5
- **Grafis UTC tetap mulus walau banyak tampil bersamaan**: overlay UTC dirender **berlapis** (Lower Third/Title/Lokasi/Sosmed/Opening • Running Text • Logo • Scoreboard), masing-masing renderer sendiri — yang disalin tiap frame hanya potongan yang berubah (diambil langsung, tanpa menyalin layar penuh), hanya kotak isinya yang digambar ke Program, lapisan kosong dijeda otomatis
- **Running text native**: teks berjalan dikirim sekali sebagai gambar lalu **digulir oleh mixer setiap frame Program** (langkah per frame sama persis, sinkron jam) → tidak patah-patah walau banyak input, grafis atau resolusi tinggi. Masuk/keluar tetap memakai animasi asli; teks diedit saat tayang langsung berganti tanpa lompat
- **UTC KLM Scoreboard (olahraga) menyatu** sebagai pilihan UTC: workspace **UTC KLM → Acara | Scoreboard** (F9), tombol **SCORE** (ON AIR) di bar bawah, kontrol cepat skor/jam/babak di tab dock **UTC KLM**, input **"Scoreboard UTC KLM"**, layar arena di monitor ke-2, aplikasi HP `/hp`. Alamat lama tetap sama (`http://IP:7171/overlay`, `/data.json`, `/data.xml`, `/api/cmd/home+1`) sehingga OBS/vMix/Companion lama tetap jalan. Data skor, turnamen & preset dari UTC KLM lama dipindahkan otomatis. API: `http://IP:8620/api/?Function=ScoreCmd&Value=home+1`
- **60 fps (dan 50/90/120 fps)** untuk output, rekam, stream & SRT: jadwal frame presisi (akumulator) sehingga 60 fps tetap 60 fps di monitor 60/75/120/144 Hz, mode Seimbang tidak lagi mengunci 30 fps, bitrate rekaman/perantara otomatis naik untuk fps tinggi, kamera & layar baru otomatis mengikuti fps output
- **Lebih ringan saat banyak input & resolusi tinggi**: monitor Preview ±30 fps saat output 50/60 fps (kecuali mode Kualitas), thumbnail yang tidak terlihat tidak digambar ulang, monitor Program tersembunyi di panel UTC tidak dijalankan

### Baru di v1.4
- **SRT caller ke gateway / decoder TV** (Pengaturan → SRT / TV, tombol **SRT** di bar bawah): MPEG-TS siaran (H.264 GOP tetap tanpa B-frame, CBR + muxrate, AAC/MP2), latensi diatur, enkripsi AES-128/192/256, Stream ID, mode caller/listener/rendezvous, encoder GPU otomatis, **sambung ulang otomatis** bila gateway restart. Berjalan bersamaan dengan Stream. API: `StartSRT`, `StopSRT`, `StartStopSRT`
- **Efek & plugin audio lengkap**: rak efek per input & Master (tombol **FX** di mixer) — 18 efek bawaan (EQ parametrik, filter, penghilang dengung 50 Hz, kompresor, limiter, gate, peredam bising, de-esser, AGC, reverb ruang/masjid, delay, chorus, flanger, tremolo, saturasi, pitch, stereo width, gain/phase), preset rantai (Vokal Siaran, Ceramah, Qiraah/Adzan, Podcast, Master Siaran…), preset sendiri, **plugin eksternal** (.js format KLM & impulse response .wav) — lihat [docs/PLUGIN-AUDIO.md](docs/PLUGIN-AUDIO.md)
- **UTC KLM Acara menyatu**: panel muncul di bawah monitor Preview/Program (monitor & transisi tetap terlihat), tata letak 3 kolom (tombol tayang • navigasi • editor), tema KLM, pilihan acara & "Semua OFF" di header
- **Kamera di daftar input mulus** (frame penuh, langsung dari stream kamera) — sebelumnya diperbarui ±2–3 kali/detik
- **Lebih ringan**: adegan diam otomatis dirender hemat (kembali penuh saat ada gerakan/rekam/stream), renderer grafis UTC baru menyala saat dipakai & jeda saat tidak ada grafis, sertifikat HTTPS dibuat di latar belakang (pembukaan pertama tidak tertahan), video sumber tidak di-throttle Chromium
- **Lebih tahan galat**: setiap modul dinyalakan terpisah — bila satu gagal, aplikasi tetap jalan

### Tampilan profesional (v1.3)
- Sistem desain baru: font **Plus Jakarta Sans** (offline), palet grafit gelap ruang kontrol, warna tally standar (Preview hijau, Program/LIVE merah, Overlay kuning)
- **Set ikon garis seragam** (100+ ikon SVG) menggantikan emoji — tampil sama persis di semua PC & HP, tidak tergantung font sistem
- Logo & ikon aplikasi baru (PC, installer, APK), layar pembuka, keadaan kosong dengan tombol cepat, label LIVE/PVW di kartu input, monitor "TIDAK ADA SUMBER"
- Panel transisi ringkas, T-Bar bergaya hardware, bar status ber-ikon, dialog/menu/notifikasi yang konsisten
- Aplikasi HP (menu, Remote, KLMCAM, KLM Call) memakai bahasa desain yang sama

### UTC KLM Acara — menyatu penuh (bukan tiruan)
Aplikasi **UTC KLM Acara 9.0 asli** kini ada di dalam KLM — semua fiturnya, tanpa dipangkas:
- **13 jenis acara** (Pengajian, Pernikahan, Khitanan, Aqiqah, Tasyakuran, Maulid, Isra Mi'raj, Halal bi Halal, Tabligh Akbar, Wisuda, Seminar, Ulang Tahun, Lainnya)
- **20 layout Lower Third**, **15 layout Title**, **14 layout Running Text**, Title **Lokasi**, **Sosial Media**, **Logo pojok** (banyak sekaligus), **Opening/Closing** animasi atau **video** (dengan suara)
- Banyak lower third sekaligus, format **B/I/U** & ukuran per baris, tema & warna, animasi masuk/keluar, posisi **seret langsung di preview**, auto-hide, **preset** acara, 12 font offline
- Buka: tombol **🎬 UTC KLM Acara** di bar atas (atau **F9**) → panel lengkap; **⧉ Jendela terpisah** untuk monitor ke‑2; tab dock **🎬 UTC Acara** untuk kontrol cepat
- Grafis **otomatis tampil di Program** (lapisan **UTC ON AIR** di atas Overlay 1–4, di bawah FTB) → ikut rekam, streaming, output eksternal, NDI. Tanpa Browser Source.
- Bisa juga dijadikan **input** "Grafis UTC KLM Acara" (untuk Overlay 1–4, layer PiP, multiview)
- Switcher di panel UTC memakai **KLM** langsung (input, Preview/Program, TAKE/CUT, transisi, FTB); OBS & vMix tetap bisa dipilih
- Suara **video opening/closing** masuk mixer audio (strip "UTC Opening/Closing")
- HP: menu **🎬 UTC KLM Acara** di APK / `http://IP-PC:8620/utc` — panel yang sama persis; Remote HP punya tombol cepat
- **Data lama otomatis pindah**: preset, logo, video & pengaturan dari `%LOCALAPPDATA%\Programs\UTC KLM Acara\data` (atau folder `utc-klm-acara` di Desktop/Downloads/Documents) disalin saat pertama dibuka. Data baru: `%APPDATA%\KLM\config\utc`
- API: `UTCShow` / `UTCHide` / `UTCToggle` (Value = `lt` `title` `ticker` `logo` `loc` `soc`), `UTCNext`, `UTCPrevious`, `UTCSelect` (Value=lt, Name=2), `UTCSetText`, `UTCHideAll`, `UTCOpening`, `UTCClosing`, `UTCOpeningClosingOff`, `UTCEvent`, `UTCPreset`, `UTCOnAir`/`On`/`Off` — contoh `http://IP:8620/api/?Function=UTCNext&Value=lt`
- Overlay untuk OBS / software lain di PC lain tetap tersedia: `http://IP:8620/utc/overlay` (`?only=lt|title|ticker|logo|loc|soc|oc`)

### Title Cepat (kanvas, 16 template × 8 tema)
Lower Third Klasik / Modern / Elegan, Judul Tengah, Running Text, Logo/Bug + LIVE, Jam & Tanggal + Hijriah, Hitung Mundur, **Pernikahan**, **Khitanan**, **Ayat/Hadits** (Arab + terjemahan), **Info Kajian/Pengajian**, Breaking/Pengumuman, Ucapan Selamat Datang, Credit Roll, Skor Lomba.
Tema: Emas Elegan, Hijau Islami, Biru Profesional, Merah Breaking, Putih Minimal, Pink Pengantin, Ungu Royal, Hitam Modern.
Animasi masuk/keluar otomatis, **antrian data** (daftar nama → Next/Prev), edit langsung dari HP, API `SetText`.

### Audio
Strip per input: fader, VU stereo, mute, **Solo**, **Auto** (audio ikut video), kirim ke **Master / Bus A / Bus B**, gain, balance, **delay sync**, **EQ 3‑band**, **kompresor**, **noise gate**. Monitor headphone + pilih perangkat output.

### Produksi
- **Rekam** MP4 (H.264) / WebM, bitrate & sumber audio bisa diatur
- **Streaming** RTMP/RTMPS/SRT ke **3 tujuan sekaligus** (YouTube, Facebook, Twitch, custom) — encoder x264 / NVENC / QuickSync / AMF / copy
- **MultiCorder** (rekam tiap kamera terpisah) · **Snapshot**
- **Instant Replay**: buffer 10–60 dtk, tandai event, slow‑motion 25–100%, putar ke program & kembali otomatis
- **Playlist** otomatis dengan transisi & durasi per item
- Simpan/buka **proyek** (`.klmmix`) + pemulihan sesi otomatis

### Kontrol
- **Shortcut keyboard** (Spasi = Cut, Enter = Transisi, 1–0 = Preview, F1–F4 = Overlay, B = FTB, Ctrl+R/L = Rekam/Live, M = Replay …)
- **Remote HP**: input, cut/transisi/T‑bar, overlay, title, audio, rekam/stream, replay, playlist
- **KLM API** — Stream Deck / Bitfocus Companion (modul HTTP generik) / aplikasi tally:
  - HTTP: `http://IP:8620/api/?Function=Cut&Input=2`  · status XML: `http://IP:8620/api`
  - TCP port `8622`: `FUNCTION`, `XML`, `TALLY`, `SUBSCRIBE TALLY`

### Ringan di PC & HP
- **Mode performa** (klik label di bar atas): 🍃 Hemat (720p, preview 15fps & 33%) • ⚖ Seimbang • 💎 Kualitas
- Preview & thumbnail berhenti otomatis saat jendela diminimize (program, rekam & streaming tetap jalan)
- Streaming encoder **Auto**: H.264 dari GPU dikirim langsung tanpa encode ulang; deteksi otomatis NVIDIA NVENC / Intel QuickSync / AMD AMF
- Input stream mode *Copy* (tanpa decode-encode), UI digabung per frame, VU meter berhenti saat tidak terlihat
- HP Remote hanya menerima gambar yang sedang ditampilkan + tombol 🍃 **hemat data**; KLMCAM punya mode 🌙 **hemat baterai** (layar gelap, kamera tetap mengirim)

### Port (tidak bentrok dengan software siaran lain, UTC KLM, KLMCAM lama)
| Layanan | Port |
|---|---|
| HTTP (mixer, HP, API, WebSocket) | 8620 |
| HTTPS (kamera & KLM Call di browser HP) | 8621 |
| TCP API | 8622 |
| UTC KLM Scoreboard (panel, overlay, HP `/hp`, data JSON/XML) | 7171 (otomatis pindah bila terpakai) |
| Terima RTMP (Stream Masuk) | 1935 |
| Terima SRT (Stream Masuk) | 9000 (bisa diubah) |

Bisa diubah di **Pengaturan → Jaringan & HP**. Jika port terpakai, KLM otomatis mencoba port lain.

---

## Catatan
- **NDI** & **Virtual Camera** butuh *NDI Tools* (gratis, ndi.video) terinstal. NDI berjalan di proses terpisah, jadi bila bermasalah aplikasi utama tetap aman. Saat ini NDI membawa video saja (audio lewat mixer/stream).
- **KLM Call** dari luar jaringan lokal butuh VPN (Tailscale/ZeroTier) atau port-forward ke PC studio.
- Plugin **VST3/VST2 64-bit** didukung (Windows). Plugin 32-bit, CLAP, dan plugin instrumen (synth/MIDI) belum. Skrip memakai **JavaScript**, bukan VB.NET.
- Performa 4K/60 sangat bergantung GPU — pakai mode Seimbang/Hemat di PC biasa.

---
KLM 1.14.2
