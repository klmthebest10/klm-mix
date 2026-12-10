# Arsitektur — KLM Native (satu beta besar)

Keputusan pengguna (9/12/2026): **mesin native jadi inti siaran, tampilan yang sekarang dipertahankan** sebagai panel
kendali (seperti vMix: UI .NET, mesin native terpisah) — tampilan harus mulus dan **crash/macet di tampilan tidak boleh
mengganggu siaran**. Semua fitur yang ada dipertahankan. Dirilis sebagai **satu beta besar** setelah semua fase selesai.
Urutan prioritas: (1) mesin native penuh, (2) fitur vMix Pro, (3) fitur OBS, (4) kerapian & tampilan pro.

Dikerjakan di cabang `native-penuh`; `main` tetap menerima perbaikan biasa. Build/uji Windows lewat `workflow_dispatch`
pada cabang (tanpa rilis). Rilis beta = gabung ke `main` dengan `[beta]`.

## 1. Tumpukan (stack)

| lapisan | pilihan | alasan |
| --- | --- | --- |
| Inti siaran | `klm-engine.exe` (C++17, D3D11, Media Foundation, WASAPI, DXGI) | sudah ada & teruji; GPU zero-copy; tidak bergantung Chromium |
| Audio | DSP native di mesin (float32 48 kHz, blok 10 ms) + `vsthost` (proses terpisah, sudah ada) | audio siaran tidak lewat proses tampilan |
| Kirim live | `hub.js` → ffmpeg sumber + ffmpeg per tujuan (beta.12) | sambung ulang per tujuan; tidak ikut tampilan |
| Proses media | jendela Chromium tersembunyi khusus WebRTC (KLMCAM, Call, Mirroring) | dekode WebRTC terpisah dari tampilan; crash tampilan tidak memutus kamera HP |
| Grafis UTC/Title/Browser | halaman offscreen (sudah) → tekstur GPU | |
| Tampilan | Electron + HTML/JS sekarang | dipertahankan; menjadi panel kendali + monitor native ditempel |
| Proses utama | Electron main: pengawas mesin, hub, server lokal | memegang semua proses siaran |

Satu mesin, satu sumber kebenaran. Tidak ada layanan tambahan.

## 2. Model keadaan (pengganti "schema")

Mesin memegang **keadaan siaran**; tampilan memegang keadaan *edit* dan mengirim perubahan. Setiap perubahan = perintah
idempoten berisi nilai lengkap (bukan selisih), sehingga tampilan yang baru dimuat cukup mengirim ulang semuanya.

```
EngineState {
  out: { w, h, fps, colour }
  inputs: map<id, Input { kind, source spec, pos/crop/rot, fx chain, layers[], audio: InAudio }>
  buses: { pgm: id, pvw: id, overlays[4]: {id, on}, ftb, trans: {type, dur, t, stingerSlot}, tbar }
  mixes: map<n, Mix { pgm, pvw, trans }>          // V01 Mix Input (Program tambahan)
  audio: { master: Bus, buses[A..G]: Bus, monitor: device, solo }
  InAudio { gain dB, mute, pan, delay ms, sendMaster, sendA..G, eq[3], comp, gate, limiter, ducking, vst[], monitor }
  outputs: map<id, Output { kind: file|ts|ndi|vcam|monitor|multiview|iso, src: pgm|mix n|input, enc, audio track map }>
  replay: { buffers per input, events[] }
  stats: { fps, renderMs, dropped render/encode/net, audio levels }
}
```

Aturan: waktu dalam 100 ns (MF) & ms dinding; audio float32 48 kHz; semua id ≤ 64 karakter `[\w.-]`.

## 3. Protokol perintah/peristiwa (pengganti "API")

Baris teks di stdin mesin (`<cmd> args…`, muatan biner bila perlu), peristiwa di stdout. Perintah yang sudah ada tetap.
Tambahan per fase:

| perintah | fungsi | fase |
| --- | --- | --- |
| `state?` / `state <json>` | tampilan baru dimuat menanyakan / mesin menjawab keadaan lengkap | M1 |
| `ain <id> <spec>` / `aoff <id>` | sumber audio native per input (perangkat WASAPI, file, kamera, stream, KLMCAM) | M2 |
| `aset <id> <json>` | gain/mute/pan/delay/send/EQ/comp/gate/limiter/ducking/monitor per input | M2 |
| `abus <name> <json>` | bus Master & A–G: level, mute, perangkat keluar, limiter | M2 |
| `alvl` (peristiwa) | meter puncak/RMS/LUFS per input & bus, 20×/dtk | M2 |
| `mplay/mpause/mseek/mrate <id>` | jam putar media milik mesin | M3 |
| `mix <n> pgm|pvw|trans …` | Mix Input / Program tambahan | V |
| `oadd <id> <json>` | output generik (file/ts/ndi/vcam/monitor/multiview/iso) dari sumber mana saja | M4 |
| `rbuf/rmark/rplay` | replay buffer & instant replay native | M4/V |

Peristiwa penting: `ready`, `stats`, `alvl`, `ostarted/ostopped/oerr`, `srcerr`, `state`.
Proses utama mencatat output aktif (sudah, beta.10) dan meneruskan peristiwa ke tampilan bila ada.

## 4. Bagian yang menggigit

- **Sinkron A/V**: jam bersama = QPC mesin; audio per sumber dengan jitter buffer 40–80 ms; video menunggu audio.
- **Drift jam perangkat audio**: resampler adaptif per perangkat (kecepatan kecil ±0,1 %).
- **Latensi monitor audio** vs siaran: jalur monitor terpisah dengan buffer kecil.
- **VST di proses terpisah**: blok tetap 10 ms; vsthost crash → bypass otomatis, siaran jalan.
- **Tampilan crash**: mesin & hub tidak bergantung koneksi tampilan; perintah idempoten; `state?` saat tampilan kembali.
- **Mesin crash**: proses utama menyalakan ulang & mengirim ulang keadaan terakhir (salinan keadaan di proses utama);
  output file ditutup rapi (MP4 fragmen/Hybrid agar file tidak rusak).
- **WebRTC tanpa Chromium utama**: proses media tersembunyi; frame ke mesin lewat memori bersama (sudah untuk KLMCAM).
- **Kompatibilitas GPU**: fallback WARP / jalur lama bila adapter tidak mendukung; tetap bisa siaran.
- **Lisensi fitur premium** tetap diperiksa (UTC, Score, KLMCAM, Mirroring) — tidak boleh bocor di jalur native.
- **Uji**: C++ hanya bisa dikompilasi di CI Windows → setiap fase menambah selftest mesin + smoke test.

## 5. Urutan bangun

### M1 — Fondasi native (prioritas 1)
- N01 mesin native bawaan menyala; tampilan tidak lagi mengomposit/encode bila mesin siap (N20).
- N02 keadaan siaran di mesin + `state?` saat tampilan dimuat ulang; proses utama menyimpan salinan untuk mesin crash (N19).
- Layar: S01, S02 (Performa), S15. Uji: tampilan dimatikan paksa saat rekam/live → output tidak putus.

### M2 — Audio native (prioritas 1)
- N03 N04 N05 V02: mixer native WASAPI, DSP per input, bus Master + A–G, monitor, VST lewat vsthost, meter.
- Tampilan audio (S06) hanya mengirim `aset/abus` & menggambar `alvl`. Web Audio tinggal untuk pratinjau lokal.

### M3 — Semua input native (prioritas 1)
- N06 N07 N08 N09 N10 N12 N13: jam media mesin, daftar putar, stream masuk, NDI, replay, mirroring, input UTC/Score.
- N11: proses media untuk KLMCAM / Call / Mirroring.

### M4 — Semua output native (prioritas 1)
- N14 N15 N16 N17 N18: MultiView, monitor/fullscreen, NDI keluar, kamera virtual, MultiCorder/ISO, multitrack.

### M5 — Fitur vMix Pro (prioritas 2)
- V01 Mix Input + Flatten · V03 replay 8 kamera · V05 Call 8 tamu mix-minus · V07 Data Source · V06 Telestrator ·
  V12 GT animasi · V13 Video Delay · V14 PowerPoint/PDF · V16 Fill & Key.

### M6 — Fitur OBS (prioritas 3)
- O01 scene bersarang & grup · O02/O03 rantai filter video & audio (RNNoise) · O04 replay buffer · O05 hotkey bebas ·
  O06 koleksi scene & profil · O07 HEVC/AV1 + Enhanced RTMP · O08 WHIP · O09 Hybrid MP4 · O11 monitoring ·
  O13 transisi per scene · O14 obs-websocket v5.

### M7 — Kerapian & tampilan pro (prioritas 4)
- P01–P04: audit kelancaran (tanpa frame > 100 ms saat siaran), panduan awal + pemeriksa kesiapan, pengaturan per
  kelompok + pencarian, konsistensi visual.

### Rilis
Gabung ke `main` dengan `[beta]` setelah M1–M7 lulus smoke test Windows + uji lapangan pengguna pada build cabang.

## 6. Kemajuan

| tanggal | tahap | hasil (uji Windows CI) |
| --- | --- | --- |
| 9/12 | M1 | mesin native menyala bawaan (PC tanpa GPU → jalur lama); tampilan dipulihkan menunggu sesi; kamera & file video native dipertahankan saat tampilan dimuat ulang (posisi disusul) — **smoke: tampilan crash paksa saat rekam native → rekaman tetap jalan & diambil alih, file utuh 9,9 dtk** |
| 9/12 | M2 (mesin) | mixer audio native di mesin: `klm-amix-core.h` (DSP, 8 bus, limiter) + `klm-audio.inl` (utas 10 ms, WASAPI keluaran, mic `ain`, `apcm`, meter `alvl`) — **selftest: Master 0,251 / bus A 0,251 (harap 0,25), sumber bisu tidak terdengar, Master → output native** |
| 9/12 | M2 (tampilan) | strip panel audio → `aset` (gain/mute/pan/delay/bus/solo/HPF/EQ/gate/kompresor/Auto/ducking), fader bus → `abus`; sumber mesin (file video, daftar putar, stream, capture card) & mic (`ain`) dicampur di mesin; input ber-efek/VST, KLMCAM, Call, Web Browser, reverb lewat bus khusus KLM `_klmM/_klmA/_klmB` (`apcm`), tanpa suara ganda. PCM sumber mesin tetap dikirim ke KLM → monitor, meter, LUFS, mix-minus, jalur rekam lama tidak berubah. Rak efek Master aktif → Master dicampur KLM (seperti dulu). Bus KLM disadap satu AudioWorklet (±47 pesan/dtk, bus diam tidak dikirim); output native merekam bus pilihan (`amix 1 <bus>`). **Smoke Windows: mixer aktif, meter mesin mengalir, rekaman native bersuara & bertahan saat tampilan crash; selftest sumber remote OK** |
| 9/12 | M3 | jembatan universal: KLM Call, Mirroring/AirPlay, Instant Replay, UTC Acara/Score sebagai input, kamera & tangkap layar jalur biasa → frame jadi (NV12, GPU) lewat pekerja KLMCAM ke mesin; input tidak tampil ±5 fps. Stream masuk & NDI sudah native (hub → `src live`). Video loop berulang sendiri di mesin saat tampilan macet. **Smoke Windows: Replay di Program & Call di Preview tampil native, `outWhy` kosong; selftest jam loop OK** |
| sisa M3 | — | daftar putar maju ke item berikutnya tanpa tampilan; WebRTC KLMCAM/Call di proses terpisah (HP tidak putus saat tampilan crash) — dipindah ke M7 (butuh perombakan link.js) |
| 9/12 | M4 | monitor luar = jendela mesin (`mon n x y w h src`, `monlist` untuk diambil alih setelah tampilan dimuat ulang); MultiView native = komposisi `MV` dengan sumber `@pvw`/`@pgm`; MultiCorder/ISO native (`ostart … iso <src>`, suara mentah input dari mixer mesin lewat `amixi`); kanvas Program KLM tidak dicat karena output native. Selftest MultiView/monitor/ISO; smoke M4 |
| sisa M4 | — | NDI keluar / kamera virtual & SRT dari mesin: butuh satu aliran MPEG-TS mesin dipakai bersama (siaran, NDI, SRT) — fd3 hanya muat satu muxer; dikerjakan bersama perombakan jalur siaran di M7 agar siaran tidak berisiko. Output jendela biasa (bukan layar penuh) & Layar TV tetap jalur KLM |
| 9/12 | M5 | Mix input (Program kedua: Preview/Program/Cut/Fade sendiri; mesin = komposisi `X<id>`; bisa ke monitor lain `src:` & MultiCorder), Data Source (CSV/Sheets/JSON/RSS/file → Title, maju otomatis, muat ulang), input PDF/PowerPoint (pdf.js; PPT → PDF lewat PowerPoint/LibreOffice), Telestrator (`tele`, `tdown/tmove/tup` dari monitor Program native). Uji tampilan Linux: semua lulus; smoke M5 |
| sisa M5 | — | replay multi-kamera di mesin, Video Delay, GT animasi keyframe, Fill & Key — butuh penyangga frame GPU / NDI alpha; dijadwalkan setelah M6 |
| 9/12 | M6 | obs-websocket v5 (electron/obsws.js + src/js/obsws.js: scene = input, Studio mode, transisi, rekam/live/replay buffer/kamera virtual, mute/volume, screenshot, event); replay buffer mesin (`rbuf`, sink memori; keluaran MF ternyata MPEG-PS → potong dari pack header sebelum SPS, kepala PSM disimpan) → MP4; rekam HEVC (`file-hevc`) dengan fallback H.264; efek audio Peredam Bising Spektral. Selftest replay/HEVC; smoke M6 |
| sisa M6 | — | AV1 & Enhanced RTMP (perlu ffmpeg ≥ 6.1), WHIP, scene bersarang bebas & transisi per scene, multitrack video — ke M7 / sesudahnya |
| 9/12 | M7 | lencana ⚡ ●●● + panel KLM Native (src/js/nstatus.js), jam MultiView (live-raster `mvclk`), pengaturan native dirapikan; v1.22.0-beta.1 digabung ke main sebagai satu beta besar. Smoke Windows M1–M6 lulus |
| setelah beta | — | NDI/SRT/kamera virtual dari mesin (pipa bernama per output), WebRTC KLMCAM/Call di proses terpisah, replay multi-kamera & Video Delay di mesin, GT animasi, Fill & Key, AV1/Enhanced RTMP, WHIP |
| 9/12 | N1 | output `pipe` mesin: pipa bernama per output (`\\.\pipe\klm-engine-<pid>-<id>`), sinkron di pack header MPEG-PS sebelum SPS, sambung ulang; hub `natOuts` (SRT copy, NDI dekode `-f mpeg`). **Smoke: SRT 720p H.264+AAC dari mesin sampai gateway, status live** |
| 9/12 | N2 | ffmpeg BtbN 8.1.x di CI (libsvtav1, av1/hevc nvenc/qsv/amf, libx265, WHIP); `vcodecEnc` live HEVC/AV1 lewat Enhanced RTMP/FLV, sink WHIP (`-f whip`, Opus). Smoke HEVC live |
| 9/12 | N3 | `rring` (penyangga replay per sudut: Program + ≤4 kamera, simpan `.mpg`), Video Delay (`src <id> delay <src> <ms>`, cincin tekstur GPU ≤512 MB, skala 0,75 bertahap) + input `delay` (cadangan JS). Selftest rring & Video Delay 600 ms |
| 9/12 | N4 | `klm-ndi.inl`: NDI Runtime dimuat dinamis, `ndi <id> <nama> W H pgm|key|src`, staging ×3 tanpa tunggu GPU, BGRX/BGRA, audio Master planar float; Fill & Key = Bus `keyOnly` (overlay + UTC di atas transparan) → `psUnpm` (alfa lurus). Selftest: kiri a=0, overlay a=255; tanpa Runtime → `ndierr` rapi |
| 9/12 | N5 | animasi keyframe Title Designer (`el.kf`: x/y/w/h/opacity/rot/scale, 6 easing, loop); edit keyframe = seret kotak oranye. Uji tampilan Linux: interpolasi & seret keyframe OK |
| 9/12 | N6 | `camhost`: jendela tersembunyi (proses renderer sendiri, token + loopback) memegang WebRTC KLMCAM/Call LAN. Server: pemilik koneksi per HP (`cam-start` terakhir) → `signal` ke pemiliknya; mixer pergi → HP milik camhost tidak diberi `mixer-gone`. Video: `kworker.js` (sama dengan tampilan) → kport → mesin. Audio: `camhost:pcm` → `apcm H<id>` + salinan `nengine:pcm` ke strip KLM. Talkback mic dibuka camhost; return feed Call = loopback lokal tampilan→camhost. Tenggang 20 dtk + re-key id input saat sesi dipulihkan. Uji Linux: tetap tersambung saat mixer putus, re-key tanpa sambung ulang, return feed sampai ke tamu |
| 12/12 | T1 | Tahap 1 mixer audio native penuh: PCM sumber mesin tidak lagi ke tampilan (kecuali `r=1` efek/VST, `k=1`); limiter true-peak Master (`lc`/`lr`/`lim`), loudness BS.1770 (`aloud`), reverb Freeverb (`rv`), solo `_klmS`, mix-minus `amm` → `_nat`; monitor (`aout 8`) & bus A/B (`aout 1/2`) dari mesin dengan coba-ulang 5 dtk. **Uji: `amix-test` (Linux/Windows), selftest mesin, smoke "Mixer audio native tahap 1"** |
| 12/12 | T1+T2+T3 | Tahap 1 tuntas: rak efek bawaan (input & Master) di mesin (`afx`, klm-amix-fx.h, diuji setara Web Audio), VST dijalankan mesin (`vstnew…`, klm-vst.inl), mix-minus tamu Call (`amm2` → proses kamera). Tahap 2 tuntas: File Audio (`src audio`), tangkap layar/jendela hanya mesin, suara PC → `apcm P<token>`. Tahap 3: rekaman/live dilanjutkan proses utama bila mesin berhenti saat tampilan tidak ada (epoch tampilan + detak `nengine:hb`, `hub.restartNative`). **Uji: amix-test, selftest, smoke Tahap 1/2/3** |
