# Membuat ikon aplikasi KLM Studio (1024 px) -> icon.png (512) + build/icon.ico
import os, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter
R = os.path.dirname(os.path.abspath(__file__)) + '/..'
PB = '/usr/share/fonts/truetype/google-fonts/Poppins-Bold.ttf'
def F(s): return ImageFont.truetype(PB, s)
S = 1024
def base(c1, c2):
    im = Image.new('RGBA', (S, S), (0,0,0,0))
    g = Image.new('RGBA', (S, S))
    d = ImageDraw.Draw(g)
    for y in range(S):
        t = y / S; d.line([(0,y),(S,y)], fill=tuple(int(c1[i]*(1-t)+c2[i]*t) for i in range(3))+(255,))
    m = Image.new('L', (S, S), 0); ImageDraw.Draw(m).rounded_rectangle([40,40,S-40,S-40], 210, fill=255)
    im.paste(g, (0,0), m)
    return im
def ctext(d, y, s, f, fill):
    w = d.textlength(s, font=f); d.text(((S-w)/2, y), s, font=f, fill=fill)

def acara():
    im = base((16,82,66),(3,22,18)); d = ImageDraw.Draw(im)
    # layar 16:9
    d.rounded_rectangle([150,230,874,640], 40, outline=(230,240,236), width=26)
    # lower third
    d.rounded_rectangle([200,500,560,590], 14, fill=(242,183,5))
    d.rounded_rectangle([200,470,700,530], 14, fill=(255,255,255))
    d.rectangle([228,488,560,510], fill=(16,82,66))
    ctext(d, 690, 'ACARA', F(150), (242,183,5))
    return im
def score():
    im = base((240,120,20),(120,30,8)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([140,250,884,620], 50, fill=(14,18,28))
    d.line([(512,300),(512,570)], fill=(60,70,90), width=10)
    f = F(240); ctext(d, 255, '2  1', f, (255,255,255))
    d.rounded_rectangle([360,560,664,640], 30, fill=(242,183,5))
    ctext(d, 562, '45:00', F(62), (14,18,28))
    ctext(d, 700, 'SCORE', F(150), (255,255,255))
    return im
def cam():
    im = base((22,163,90),(6,58,32)); d = ImageDraw.Draw(im)
    # HP
    d.rounded_rectangle([300,170,724,860], 70, fill=(14,18,24), outline=(235,255,244), width=22)
    d.rounded_rectangle([450,210,574,236], 12, fill=(60,70,80))
    # ikon kamera video di layar
    d.rounded_rectangle([370,430,600,600], 30, fill=(110,231,168))
    d.polygon([(610,515),(680,460),(680,570)], fill=(110,231,168))
    # gelombang wifi
    for i,r in enumerate([70,130,190]):
        d.arc([512-r,330-r,512+r,330+r], 220, 320, fill=(235,255,244), width=22)
    ctext(d, 680, 'CAM', F(110), (235,255,244))
    return im
def dome(d, cx, base_y, w, col):
    h = w*0.9
    d.pieslice([cx-w/2, base_y-h, cx+w/2, base_y+h*0.2], 180, 360, fill=col)
    d.rectangle([cx-w/2, base_y-h*0.42, cx+w/2, base_y+w*0.55], fill=col)
    d.polygon([(cx, base_y-h*1.0-60),(cx-10, base_y-h*0.95),(cx+10, base_y-h*0.95)], fill=col)
def tv():
    im = base((22,48,98),(6,14,36)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([110,190,914,700], 46, fill=(8,14,30), outline=(226,232,255), width=26)
    d.rectangle([440,700,584,780], fill=(226,232,255)); d.rounded_rectangle([330,770,694,812], 20, fill=(226,232,255))
    ctext(d, 250, '04:52', F(210), (255,215,90))
    xs = [190,310,430,550,670,790]
    for i,x in enumerate(xs):
        d.rounded_rectangle([x-50,560,x+50,640], 14, fill=(255,215,90) if i==1 else (40,64,120))
    return im
def masjid():
    im = base((15,118,80),(4,44,30)); d = ImageDraw.Draw(im)
    col = (245,236,200)
    dome(d, 512, 520, 360, col)
    d.rectangle([250,560,774,800], fill=col)
    for x in [200, 824]:
        d.rectangle([x-28,330,x+28,800], fill=col)
        d.polygon([(x,250),(x-40,340),(x+40,340)], fill=col)
    d.rounded_rectangle([462,640,562,800], 50, fill=(15,90,60))
    # bulan sabit
    d.ellipse([462,120,562,220], fill=(255,215,90)); d.ellipse([486,110,586,210], fill=(15,118,80))
    return im
OUT = {'utc-acara': acara, 'utc-score': score, 'klmcam': cam, 'masjid-tv': tv, 'masjid-app': masjid}
os.makedirs(R+'/art/icons', exist_ok=True)
for k, fn in OUT.items():
    im = fn()
    im.save(f'{R}/art/icons/{k}.png')
    if os.path.isdir(f'{R}/{k}'):
        im.resize((512,512), Image.LANCZOS).save(f'{R}/{k}/icon.png')
        os.makedirs(f'{R}/{k}/build', exist_ok=True)
        im.resize((256,256), Image.LANCZOS).save(f'{R}/{k}/build/icon.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
sheet = Image.new('RGBA', (S*5//2, S//2), (20,20,24,255))
for i,k in enumerate(OUT): sheet.paste(Image.open(f'{R}/art/icons/{k}.png').resize((S//2,S//2)), (i*S//2,0), Image.open(f'{R}/art/icons/{k}.png').resize((S//2,S//2)))
sheet.save('/tmp/icons-sheet.png'); print('ok')
