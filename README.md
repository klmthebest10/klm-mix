# KLM Studio

Aplikasi siaran & masjid dari keluarga KLM, masing-masing berdiri sendiri (tidak perlu aplikasi KLM utama).

| Aplikasi | PC Windows | Android | Untuk |
|---|---|---|---|
| **UTC Acara** | `UTC-Acara-Setup.exe` | `UTC-Acara.apk` (remote panel) | Grafis acara: lower third, title, running text, logo, lokasi, sosmed, opening/closing — overlay untuk vMix, OBS, dll. |
| **UTC Score** | `UTC-Score-Setup.exe` | `UTC-Score.apk` (remote panel) | Scoreboard sepak bola, futsal, voli, basket, bulu tangkis + layar arena & turnamen |
| **KLMCAM** | `KLMCAM-Setup.exe` (penerima) | `KLMCAM.apk` (kamera) | HP jadi kamera wireless untuk vMix / OBS lewat WiFi |
| **Layar TV Masjid** | `Layar-TV-Masjid.exe` | `Layar-TV-Masjid.apk` (Android TV box) | Jam, jadwal sholat, iqomah, running text, info masjid — dari website masjid |
| **Aplikasi Masjid** | `Aplikasi-Masjid.exe` | `Aplikasi-Masjid.apk` | Website masjid sebagai aplikasi jamaah |

Unduh: **Releases → latest**. Setiap push ke `main` membangun ulang semua berkas (`.github/workflows/rilis.yml`).

## Alamat untuk vMix / OBS
- UTC Acara overlay: `http://127.0.0.1:8630/utc/overlay` (1920×1080, transparan)
- UTC Score overlay: `http://127.0.0.1:7171/overlay` · layar arena `/arena` · data `/data.xml`
- KLMCAM kamera N: `http://127.0.0.1:8640/out/N` (`?audio=0`, `?fit=cover`, `?mirror=1`)

vMix: Add Input → Web Browser. OBS: Sources → Browser. Beri judul input vMix "KLMCAM 1" dst. agar tally di HP otomatis.

## Struktur
```
utc-acara/  utc-score/  klmcam/   aplikasi desktop (Electron) + server lokal (node server.js = tanpa jendela)
shared/                           kerangka jendela bersama (sync-shared.sh menyalin ke tiap aplikasi)
android/                          satu proyek Android, 4 flavor: utcacara, utcscore, klmcam, masjid
masjid-tv/android/                aplikasi Android box Layar TV Masjid (alamat masjid diisi saat pertama dipasang)
web-launcher/                     peluncur Windows (Go) untuk Layar TV Masjid & Aplikasi Masjid
art/                              ikon (art/icons.py, art/android-icons.sh)
```
Sumber UTC Acara/Score & halaman kamera KLMCAM diambil dari repo `klm-mix` (salinan, disesuaikan agar mandiri).
