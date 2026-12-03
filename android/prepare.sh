#!/bin/sh
# siapkan aset per aplikasi (dipanggil sebelum gradle): halaman kamera KLMCAM & ikon
set -e
cd "$(dirname "$0")"
R=..
cp $R/klmcam/phone/* app/src/klmcam/assets/
echo 'aset siap (ikon dibuat oleh art/android-icons.sh)'
