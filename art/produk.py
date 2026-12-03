# Gambar produk 1024x1024 untuk lynk.id
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter
SH = '/home/claude/shots'; ICN = '/home/claude/klm-studio/art/icons'
PB = '/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf'
PM = '/usr/share/fonts/truetype/google-fonts/Poppins-Medium.ttf'
F = lambda s, b=True: ImageFont.truetype(PB if b else (PM if os.path.exists(PM) else PB), s)
W = 1024

def bg(c1, c2):
    im = Image.new('RGB', (W, W)); d = ImageDraw.Draw(im)
    for y in range(W):
        t = y / W; d.line([(0, y), (W, y)], fill=tuple(int(c1[i]*(1-t)+c2[i]*t) for i in range(3)))
    return im
def rr(img, r):
    m = Image.new('L', img.size, 0); ImageDraw.Draw(m).rounded_rectangle([0, 0, img.size[0]-1, img.size[1]-1], r, fill=255)
    o = img.convert('RGBA'); o.putalpha(m); return o
def paste_shadow(base, img, xy, r=18):
    img = rr(img, r)
    sh = Image.new('RGBA', (img.size[0]+60, img.size[1]+60), (0,0,0,0))
    ImageDraw.Draw(sh).rounded_rectangle([30, 34, 30+img.size[0], 34+img.size[1]], r, fill=(0,0,0,150))
    sh = sh.filter(ImageFilter.GaussianBlur(16))
    base.paste(sh, (xy[0]-30, xy[1]-30), sh); base.paste(img, xy, img)
def fit(p, w, h=None, crop=None):
    im = Image.open(p).convert('RGB')
    if crop: im = im.crop(crop)
    if h is None: h = int(im.size[1] * w / im.size[0])
    return im.resize((w, h), Image.LANCZOS)
def phone(img, w):
    h = int(img.size[1] * w / img.size[0])
    f = Image.new('RGBA', (w+28, h+28), (0,0,0,0)); d = ImageDraw.Draw(f)
    d.rounded_rectangle([0, 0, w+27, h+27], 44, fill=(18,20,26)); 
    f.paste(rr(img.resize((w, h), Image.LANCZOS), 32), (14, 14), rr(img.resize((w, h), Image.LANCZOS), 32))
    return f
def header(im, icon, title, tag, col=(255,255,255), acc=(242,183,5)):
    d = ImageDraw.Draw(im)
    ic = Image.open(f'{ICN}/{icon}.png').convert('RGBA').resize((120, 120), Image.LANCZOS)
    im.paste(ic, (56, 52), ic)
    d.text((196, 52), title, font=F(64), fill=col)
    d.text((198, 132), tag, font=F(28, False), fill=acc)
def bullets(im, items, y, x=60, col=(235,240,248), dot=(242,183,5), size=27, gap=46):
    d = ImageDraw.Draw(im)
    for i, t in enumerate(items):
        d.ellipse([x, y+i*gap+12, x+14, y+i*gap+26], fill=dot)
        d.text((x+28, y+i*gap), t, font=F(size, False), fill=col)
def badge(im, text, xy, bgc=(242,183,5), fg=(10,14,20)):
    d = ImageDraw.Draw(im); f = F(26); w = d.textlength(text, font=f)
    d.rounded_rectangle([xy[0], xy[1], xy[0]+w+36, xy[1]+50], 25, fill=bgc); d.text((xy[0]+18, xy[1]+8), text, font=f, fill=fg)

out = {}
# ---------- UTC Acara ----------
im = bg((10,48,38), (4,14,12))
header(im, 'utc-acara', 'UTC Acara', 'Grafis siaran acara untuk vMix & OBS')
stage = bg((40,52,70), (10,12,18)).resize((1920,1080))
ov = Image.open(f'{SH}/utc-ov.png').convert('RGB')
# latar papan catur overlay → ganti latar panggung
mix = Image.blend(stage, ov, 1.0)
paste_shadow(im, fit(f'{SH}/utc-control2.png', 900, 470, crop=(0,0,1400,731)), (62, 214))
paste_shadow(im, ov.resize((400, 225), Image.LANCZOS), (580, 760))
bullets(im, ['Lower third, title, running text', 'Logo, lokasi, sosmed', 'Opening & closing video', 'Pengajian, nikah, khitanan', 'Remote dari HP (APK)'], 730, size=24, gap=42)
badge(im, 'PC .exe  +  HP .apk', (62, 950))
out['utc-acara'] = im
# ---------- UTC Score ----------
im = bg((150,60,10), (30,10,4))
header(im, 'utc-score', 'UTC Score', 'Scoreboard siaran olahraga', acc=(255,215,140))
paste_shadow(im, fit(f'{SH}/score.png', 760), (62, 214))
paste_shadow(im, phone(Image.open(f'{SH}/score-hp.png').convert('RGB'), 210), (790, 300))
paste_shadow(im, fit(f'{SH}/score-arena.png', 420), (62, 700))
bullets(im, ['Sepak bola, futsal, voli,', 'basket, bulu tangkis', 'Layar arena & turnamen', 'Overlay vMix / OBS'], 720, x=520, size=25, gap=44, dot=(255,215,140))
badge(im, 'PC .exe  +  HP .apk', (520, 920), bgc=(255,215,140))
out['utc-score'] = im
# ---------- KLMCAM ----------
im = bg((10,90,52), (3,22,14))
header(im, 'klmcam', 'KLMCAM', 'HP jadi kamera wireless untuk vMix & OBS', acc=(110,231,168))
dash = Image.open(f'{SH}/dash1.png').convert('RGB')
scene = bg((70,90,120), (16,20,30)).resize((411, 231)); sd = ImageDraw.Draw(scene)
sd.rectangle([0, 170, 411, 231], fill=(40,30,24)); sd.ellipse([175, 70, 235, 130], fill=(230,200,170)); sd.rounded_rectangle([150, 125, 260, 231], 30, fill=(20,60,50))
dash.paste(scene, (19, 83))
paste_shadow(im, fit(None or f'{SH}/dash1.png', 1, 1) if False else dash.resize((760, int(800*760/1300)), Image.LANCZOS), (62, 214))
cam = Image.open(f'{SH}/cam1.png').convert('RGB'); cs = scene.resize((400, 225)); cam.paste(cs, (0, 288))
paste_shadow(im, phone(cam, 220), (780, 250))
bullets(im, ['Lewat WiFi, tanpa internet & tanpa kabel', 'Sampai 8 HP sekaligus (CAM 1–8)', 'Zoom, senter, ganti kamera dari PC', 'Tally merah/hijau otomatis dari vMix', 'Kualitas 720p – 4K, audio HP'], 720, size=25, gap=44, dot=(110,231,168))
badge(im, 'PC .exe  +  HP .apk', (62, 950), bgc=(110,231,168))
out['klmcam'] = im
# ---------- Layar TV Masjid ----------
im = bg((22,48,98), (5,10,28))
header(im, 'masjid-tv', 'Layar TV Masjid', 'Jam & jadwal sholat digital untuk TV', acc=(255,215,90))
tvf = Image.new('RGB', (860, 500), (8,10,16)); tvf.paste(fit(f'{SH}/tv.png', 830, 467), (15, 16))
paste_shadow(im, tvf, (62, 220), r=14)
ImageDraw.Draw(im).rectangle([450, 720, 534, 760], fill=(200,205,220)); ImageDraw.Draw(im).rounded_rectangle([380, 755, 604, 775], 10, fill=(200,205,220))
paste_shadow(im, phone(Image.open(f'{SH}/tv-hp.png').convert('RGB'), 150), (820, 520))
bullets(im, ['Adzan, iqomah, hitung mundur otomatis', 'Running text, kas, agenda, petugas Jum\'at', 'Diatur dari HP / website — banyak TV', 'Android TV box (.apk) & PC (.exe)'], 800, size=25, gap=44, dot=(255,215,90))
out['masjid-tv'] = im
# ---------- Website Masjid ----------
im = bg((12,100,68), (3,30,20))
header(im, 'masjid-app', 'Website Masjid', 'Domain & database sendiri untuk masjid Anda', acc=(255,215,90))
d = ImageDraw.Draw(im)
d.rounded_rectangle([62, 216, 962, 270], 14, fill=(255,255,255)); d.text((84, 224), 'https://masjid-anda.com', font=F(28, False), fill=(40,60,50))
feats = ['Jadwal sholat & imsakiyah', 'Kegiatan & petugas Jum\'at', 'Laporan keuangan & rekening', 'Galeri foto, video & blog', 'Forum, polling, tanya ustadz', 'Al-Qur\'an & program khatam', 'Notifikasi HP (web push)', '5 bahasa: ID · EN · KO · AR · MS']
for i, t in enumerate(feats):
    x = 62 + (i % 2) * 455; y = 300 + (i // 2) * 92
    d.rounded_rectangle([x, y, x+440, y+76], 16, fill=(255,255,255,30) if False else (20,80,56))
    d.line([(x+22,y+40),(x+32,y+50),(x+50,y+28)], fill=(255,215,90), width=6); d.text((x+64, y+20), t, font=F(24, False), fill=(240,250,244))
paste_shadow(im, phone(Image.open(f'{SH}/tv-hp.png').convert('RGB'), 120), (850, 690))
bullets(im, ['+ Layar TV Masjid (/tv) terhubung otomatis', '+ Aplikasi HP jamaah (.apk) & PC (.exe)', '+ Dipasang & diatur oleh tim KLM'], 700, size=25, gap=46, dot=(255,215,90))
badge(im, 'Untuk masjid di Korea', (62, 900))
out['masjid-web'] = im

for k, im in out.items():
    im.convert('RGB').save(f'{SH}/produk-{k}.jpg', quality=90)
sheet = Image.new('RGB', (W*5//2, W//2))
for i, k in enumerate(out): sheet.paste(out[k].convert('RGB').resize((W//2, W//2)), (i*W//2, 0))
sheet.save(f'{SH}/produk-sheet2.jpg', quality=85); print('ok')
