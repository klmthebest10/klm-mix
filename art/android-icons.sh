#!/bin/sh
# membuat ikon mipmap & aset tiap flavor Android dari art/icons/*.png (jalankan lokal, hasil di-commit)
cd "$(dirname "$0")/../android"
python3 - <<'PY'
from PIL import Image
import os
m = {'utcacara': 'utc-acara', 'utcscore': 'utc-score', 'klmcam': 'klmcam', 'masjid': 'masjid-app'}
for fl, ic in m.items():
    im = Image.open('../art/icons/%s.png' % ic).convert('RGBA')
    im.resize((256, 256), Image.LANCZOS).save('app/src/%s/assets/icon.png' % fl)
    for d, s in [('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)]:
        p = 'app/src/%s/res/mipmap-%s/ic_launcher.png' % (fl, d)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        im.resize((s, s), Image.LANCZOS).save(p)
print('aset siap')
PY
