# Recon — KLM (Kinetic Live Mixer) 1.21.0-beta.12

Peta keadaan KLM sekarang sebagai titik awal "KLM Native" (satu beta besar). Ditulis dari kode di repo ini
(bukan dari ingatan), lalu dibandingkan dengan vMix Pro dan OBS Studio 32 di `features.csv`.

## Bentuk aplikasi sekarang

| bagian | teknologi | proses |
| --- | --- | --- |
| Tampilan (UI) | HTML/JS, satu halaman (`src/index.html`, `src/js/*.js`) | proses tampilan Electron |
| Keadaan mixer (input, Preview/Program, transisi, overlay) | JS (`KM.state`, `engine.js`) — **acuan tunggal** | proses tampilan |
| Komposit Program/Preview | WebGL di proses tampilan, ATAU mesin native D3D11 (`native/engine/klm-engine.cpp`) bila "Mesin video native" dinyalakan (bawaan: **mati**) | tampilan / `klm-engine.exe` |
| Audio (mixer, EQ, kompresor, gate, ducking, LUFS, VST lewat AudioWorklet) | Web Audio | proses tampilan |
| Rekam / streaming | jalur native (mesin → MPEG → ffmpeg) bila SEMUA input didukung native; selain itu MediaRecorder di tampilan → ffmpeg | mesin / tampilan + hub |
| Pengirim live | `electron/hub.js`: satu ffmpeg sumber + satu ffmpeg per tujuan (beta.12) | proses utama |
| Grafis UTC Acara / Score | halaman offscreen (renderer terpisah) → tekstur GPU ke mesin | renderer offscreen |
| KLMCAM, KLM Call | WebRTC Chromium di proses tampilan → frame ke mesin | proses tampilan |
| Server lokal, API, HP remote | `electron/server.js` (HTTP/WS 8620) | proses utama |

## Ketergantungan siaran pada proses tampilan (yang membuat siaran bisa terganggu)

1. **Audio** seluruhnya di Web Audio. Mesin native membuka mic/kartu capture & audio file, tetapi PCM dikirim ke
   tampilan (`nengine:pcm`), dicampur di sana, lalu dikirim balik ke mesin (`aud`). Tampilan tersendat = audio siaran putus.
2. **Keadaan** (Program, transisi, overlay) hanya ada di tampilan. Tampilan dimuat ulang = mesin kehilangan acuan sampai
   tampilan menyusun ulang.
3. **Jam putar video** mengikuti elemen `<video>` di tampilan (dekode DXVA di mesin, posisi dari tampilan).
4. **Input belum native**: Daftar Putar sebagian, Instant Replay, KLM Call, Mirroring HP, input UTC/Score sebagai
   input biasa, File Audio (tanpa video). Satu saja di Program/daftar input → rekam/live jatuh ke jalur tampilan.
5. **KLMCAM & Call**: dekode WebRTC di proses tampilan.
6. **Output lain**: MultiView, NDI keluar, kamera virtual, monitor eksternal dibuat dari kanvas tampilan.
7. Bila mesin native mati (bawaan), semua di atas di tampilan.

Bukti lapangan: laporan Kesehatan 6/12 (crash tampilan 0x80000003 + "bilah atas polos" berulang saat siaran);
beta.10 menambal (sesi live native bertahan & sambung ulang otomatis), beta.12 memisah pengirim per tujuan.

## Perintah mesin native yang sudah ada

`camlist cam camtest camoff camexp crel ulay uclear utex stex ptex ureset utk ublob utkgeo utklive kenc kraw kdecoff aud
ostart ostop obr probe parent out card cardoff rect src del srcimg comp ovl naud camaud avoff vt pvw pgm trans tbar szoom
segmodel segnorm bsize ftb ipos fx lut3 seg segm stats quit`

Sumber native: warna/gradien, color bars, layar (DXGI), jendela, kamera/capture (MF), file video & gambar (DXVA/WIC),
Web Browser offscreen, Title (tekstur), KLMCAM (frame dari tampilan), komposisi berlapis (Virtual Set/PiP), latar AI,
UTC (tekstur offscreen). Transisi native: semua termasuk stinger. Efek: posisi/rotasi/crop, koreksi warna, LUT 3D,
chroma/luma key, sharpen, WB. Encoder: MF H.264 (NVENC/QSV/AMF lewat MFT), MP4 & MPEG.

## Jenis input KLM

Warna/Gradien · Color Bars + Tone · Gambar/Foto/GIF · Video · File Audio · Daftar Putar · Kamera/Capture Card ·
Mic/Audio Device · Tangkap Layar/Jendela · KLMCAM · KLM Call · Title Cepat · Web Browser · Instant Replay ·
Virtual Set · Video dari URL · Stream Masuk (RTMP/SRT/RTSP/NDI) · Mirroring HP · UTC Acara · UTC Score

## Layar (S-ID)

S01 Utama (Preview/Program/transisi/T-bar/daftar input/dock) · S02 Pengaturan · S03 Tambah input · S04 Properti input
(posisi, warna, LUT, key, latar AI, audio) · S05 Panel Live (akun, metadata, komentar) · S06 Mixer audio + FX/VST ·
S07 Rekam & MultiCorder · S08 Replay · S09 MultiView/Output · S10 UTC Acara · S11 UTC Score · S12 Title Designer ·
S13 Script/Rundown · S14 PTZ · S15 Kesehatan · S16 Lisensi · S17 HP remote (APK) · S18 KLMCAM (APK)
