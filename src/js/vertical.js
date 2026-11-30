/* KLM - Output Vertikal 9:16 (TikTok / Reels / YouTube Shorts) BERSAMAAN dengan siaran horizontal.
   Dibuat dari Program dengan susunan sendiri:
   - "Penuh + latar blur": seluruh Program (termasuk grafis UTC/lower third) di tengah, latar = Program diperbesar & diburamkan,
     judul di atas & teks di bawah (mis. "LIVE • Pengajian Akbar" / ajakan follow), logo opsional.
   - "Potong 9:16": bagian Program dipotong setinggi layar, posisi potong bisa digeser (kiri/tengah/kanan).
   Bisa streaming ke tujuan RTMP sendiri (TikTok/IG/Shorts) dan/atau direkam ke file — terpisah dari streaming utama. */
'use strict';
(function (KM) {
  const h = KM.h;
  const V = KM.vert = { streaming: false, recording: false, stats: null, t0: 0, rt0: 0, panel: false };
  const DEF = { res: 1080, mode: 'fit', cropX: 0.5, zoom: 1, top: '', bottom: '', topColor: '#ffffff', band: true, logo: '', vbitrate: 4500, destinations: [{ name: 'TikTok', url: '', key: '', enabled: true }, { name: 'Instagram', url: '', key: '', enabled: false }, { name: 'YouTube Shorts', url: 'rtmp://a.rtmp.youtube.com/live2', key: '', enabled: false }] };
  V.cfg = () => { const c = KM.settings.vert || (KM.settings.vert = {}); for (const k in DEF) if (c[k] == null) c[k] = KM.deepClone(DEF[k]); return c; };
  /** kanvas vertikal perlu digambar (ada output aktif / panel terbuka) */
  V.busy = () => V.streaming || V.recording || V.panel;

  const cv = V.canvas = document.createElement('canvas');
  const g = cv.getContext('2d', { alpha: false });
  const small = document.createElement('canvas'); small.width = 90; small.height = 160; const sg = small.getContext('2d', { alpha: false });
  let logoImg = null, logoSrc = '';
  function size() { const r = +V.cfg().res === 720 ? 720 : 1080; const w = r, hh = Math.round(r * 16 / 9); if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; } }
  function wrapText(c, text, maxW) { const out = []; let cur = ''; for (const w of String(text).split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (cur && c.measureText(t).width > maxW) { out.push(cur); cur = w; } else cur = t; } if (cur) out.push(cur); return out.slice(0, 3); }

  function paint() {
    const E = KM.engine, P = E && E.prog; if (!P || !P.width) return;
    size();
    const c = V.cfg(), W = cv.width, H = cv.height, PW = P.width, PH = P.height;
    if (c.mode === 'crop') {
      const cw = Math.min(PW, PH * 9 / 16), sx = (PW - cw) * KM.clamp(+c.cropX, 0, 1);
      g.drawImage(P, sx, 0, cw, PH, 0, 0, W, H);
    } else {
      // latar: potongan tengah Program diperkecil lalu diperbesar dengan blur (murah: blur di kanvas 90×160)
      const cw = Math.min(PW, PH * 9 / 16);
      sg.filter = 'blur(4px)'; sg.drawImage(P, (PW - cw) / 2, 0, cw, PH, -8, -8, 106, 176); sg.filter = 'none';
      g.imageSmoothingEnabled = true; g.drawImage(small, 0, 0, W, H);
      g.fillStyle = 'rgba(0,0,0,.38)'; g.fillRect(0, 0, W, H);
      const z = KM.clamp(+c.zoom || 1, 1, 1.8), mw = W * z, mh = mw * PH / PW, mx = (W - mw) / 2, my = Math.round((H - mh) / 2);
      g.save(); g.beginPath(); g.rect(0, my, W, mh); g.clip(); g.drawImage(P, mx, my, mw, mh); g.restore();
      // teks atas & bawah di pita blur
      const u = W / 1080, pad = 64 * u;
      const drawBlock = (txt, yTop, yBot, size2, weight, color, anchorBottom) => {
        if (!txt) return;
        g.font = weight + ' ' + Math.round(size2 * u) + 'px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
        const lines = wrapText(g, txt, W - pad * 2), lh = size2 * u * 1.18, total = lines.length * lh;
        let y = anchorBottom ? yBot - total : yTop + Math.max(0, (yBot - yTop - total) / 2);
        g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = color;
        g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 12 * u;
        for (const l of lines) { g.fillText(l, W / 2, y); y += lh; }
        g.shadowBlur = 0;
      };
      drawBlock(c.top, 120 * u, my - 30 * u, 66, '800', c.topColor || '#fff');
      drawBlock(c.bottom, my + mh + 30 * u, H - 150 * u, 46, '600', 'rgba(255,255,255,.92)');
    }
    if (c.mode === 'crop' && (c.top || c.bottom) && c.band) {
      const u = W / 1080; g.font = '800 ' + Math.round(58 * u) + 'px "Plus Jakarta Sans", "Segoe UI", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (c.top) { g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, 110 * u, W, 110 * u); g.fillStyle = c.topColor || '#fff'; g.fillText(c.top, W / 2, 165 * u, W - 80 * u); }
      if (c.bottom) { g.font = '600 ' + Math.round(42 * u) + 'px "Plus Jakarta Sans", "Segoe UI", Arial'; g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, H - 300 * u, W, 90 * u); g.fillStyle = '#fff'; g.fillText(c.bottom, W / 2, H - 255 * u, W - 80 * u); }
    }
    // logo kiri atas
    if (c.logo) {
      if (logoSrc !== c.logo) { logoSrc = c.logo; logoImg = new Image(); logoImg.src = c.logo; }
      if (logoImg && logoImg.complete && logoImg.naturalWidth) { const u = W / 1080, lh = 120 * u, lw = lh * logoImg.naturalWidth / logoImg.naturalHeight; g.drawImage(logoImg, 48 * u, 48 * u, Math.min(lw, 360 * u), lh); }
    }
    // tanda LIVE kecil saat streaming (hanya di monitor panel, tidak di output) — tidak digambar ke kanvas
  }
  let lastPaint = 0;
  KM.on('frame', () => {
    if (!V.busy()) return;
    const now = performance.now(), fps = +KM.settings.fps || 30;
    if (now - lastPaint < 1000 / Math.min(fps, 60) - 2) return; lastPaint = now;
    try { paint(); } catch (e) { console.warn('[KLM] vertikal', e); }
  });

  // ---------- streaming & rekam ----------
  const H264 = ['video/webm;codecs=h264,opus', 'video/x-matroska;codecs=avc1,opus'];
  let vStream = null;
  function stream() {
    if (!vStream || vStream.getVideoTracks()[0].readyState === 'ended') vStream = cv.captureStream(+KM.settings.fps || 30);
    return new MediaStream([...vStream.getVideoTracks(), ...KM.audio.streamOf('M').getAudioTracks()]);
  }
  V.startStream = async function () {
    if (V.streaming) return true;
    const R = KM.rec, c = V.cfg();
    const dests = c.destinations.filter((d) => d.enabled && (d.url || '').trim()).map((d) => ({ enabled: true, url: R.joinKey(d.url.trim(), (d.key || '').trim()) }));
    if (!dests.length) { KM.toast('Isi URL server & stream key tujuan vertikal (TikTok/IG/Shorts) dulu', 'warn'); V.open(); return false; }
    size(); paint();
    const h264 = H264.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
    let encoder = 'copy';
    if (!h264) encoder = (await R.detectEncoders()).best;
    const vb = +c.vbitrate || 4500;
    const vbps = encoder === 'copy' ? vb * 1000 : Math.max(vb * 2500, 8000000);
    const cfg = { encoder, preset: 'veryfast', videoBitrate: vb, audioBitrate: KM.settings.stream.audioBitrate || 160, fps: KM.settings.fps, destinations: dests };
    V.streaming = true; // agar kanvas langsung digambar
    const r = await R.openHubOut('stream', { cfg }, (m) => {
      if (m.t === 'stats') { V.stats = m; }
      else if (m.t === 'log') V.log = ((V.log || '') + m.msg).slice(-4000);
      else if ((m.t === 'ended' || m.t === 'closed') && V.streaming) { KM.toast('Streaming vertikal terputus — cek internet / stream key', 'err', 7000); V.stopStream(true); }
    });
    if (!r.ok) { V.streaming = false; KM.toast('Gagal streaming vertikal: ' + r.msg, 'err', 6000); KM.changed('vert'); return false; }
    V.ws = r.ws; V.mr = R.pipeRecorder(r.ws, stream(), h264 || 'video/webm;codecs=vp8,opus', vbps, 100);
    V.t0 = Date.now();
    KM.toast('● LIVE vertikal 9:16 dimulai (' + dests.length + ' tujuan)', 'rec', 4000);
    KM.changed('vert');
    return true;
  };
  V.stopStream = function (silent) {
    if (!V.streaming) return;
    V.streaming = false;
    try { V.mr && V.mr.stop(); } catch (e) {}
    const ws = V.ws; setTimeout(() => { try { ws && ws.close(); } catch (e) {} }, 400);
    V.mr = null; V.ws = null; V.stats = null;
    if (silent !== true) KM.toast('Streaming vertikal dihentikan');
    KM.changed('vert');
  };
  V.startRec = async function () {
    if (V.recording) return true;
    const R = KM.rec, mime = R.pickMime(KM.settings.recFormat);
    if (!mime) { KM.toast('Perekaman tidak didukung', 'err'); return false; }
    size(); V.recording = true; paint();
    const name = 'KLM-Vertikal-' + KM.stamp() + '.' + (mime.startsWith('video/mp4') ? 'mp4' : mime.includes('matroska') ? 'mkv' : 'webm');
    const w = await R.makeWriter(name, 'rec');
    const mr = new MediaRecorder(stream(), { mimeType: mime, videoBitsPerSecond: Math.round((+V.cfg().vbitrate || 4500) * 1000 * 1.8), audioBitsPerSecond: (KM.settings.recAudioKbps || 192) * 1000 });
    mr.ondataavailable = (e) => { if (e.data && e.data.size) w.write(e.data); };
    mr.onstop = async () => { const p = await w.close(); KM.toast('Rekaman vertikal tersimpan: ' + p, 'ok', 5000); };
    mr.start(1000);
    V.rec = mr; V.rt0 = Date.now();
    KM.toast('● Merekam vertikal ke ' + name, 'rec');
    KM.changed('vert');
    return true;
  };
  V.stopRec = function () { if (!V.recording) return; V.recording = false; try { V.rec && V.rec.stop(); } catch (e) {} V.rec = null; KM.changed('vert'); };

  // ---------- panel ----------
  V.open = function () {
    const c = V.cfg(), { sel, chk, row } = KM.dialogs.helpers;
    V.panel = true; size(); paint();
    const save = () => KM.saveSettings();
    const mon = h('div.vmon', cv, h('div.vbadge'));
    const status = h('div.vstat');
    const btns = h('div.vbtns');
    const upd = () => {
      btns.replaceChildren(
        h('button.btn' + (V.streaming ? '.live' : '.pri'), { onclick: async () => { if (V.streaming) V.stopStream(); else await V.startStream(); upd(); } }, KI.el(V.streaming ? 'stop' : 'radio'), V.streaming ? 'Hentikan live vertikal' : 'Mulai live vertikal'),
        h('button.btn' + (V.recording ? '.live' : ''), { onclick: async () => { if (V.recording) V.stopRec(); else await V.startRec(); upd(); } }, KI.el(V.recording ? 'stop' : 'rec'), V.recording ? 'Hentikan rekam' : 'Rekam vertikal'));
      const s = [];
      if (V.streaming) s.push('LIVE ' + KM.fmtTime(Date.now() - V.t0) + (V.stats && V.stats.bitrate ? ' · ' + V.stats.bitrate : ''));
      if (V.recording) s.push('REC ' + KM.fmtTime(Date.now() - V.rt0));
      status.textContent = s.join('   ') || cv.width + '×' + cv.height + ' · ' + (KM.settings.fps || 30) + ' fps — belum ditayangkan';
      mon.querySelector('.vbadge').textContent = V.streaming ? '● LIVE' : V.recording ? '● REC' : '';
      mon.classList.toggle('on', V.streaming || V.recording);
    };
    const tick = setInterval(upd, 1000);
    const txt = (k, ph) => h('input.grow', { value: c[k] || '', placeholder: ph, oninput: (e) => { c[k] = e.target.value; save(); } });
    const cropRow = h('div.kv', ...KM.dialogs.helpers.slider('Posisi potong', 0, 1, 0.01, () => +c.cropX, (v) => { c.cropX = v; save(); }, (v) => (v < 0.34 ? 'kiri' : v > 0.66 ? 'kanan' : 'tengah') + ' ' + Math.round(v * 100) + '%'));
    const zoomRow = h('div.kv', ...KM.dialogs.helpers.slider('Perbesar gambar', 1, 1.8, 0.05, () => +c.zoom || 1, (v) => { c.zoom = v; save(); }, (v) => Math.round(v * 100) + '%'));
    const modeVis = () => { cropRow.hidden = c.mode !== 'crop'; zoomRow.hidden = c.mode === 'crop'; };
    const logoBtn = h('button.btn', { onclick: async () => { const [f] = await KM.pickFiles('image/*'); if (!f) return; const r = new FileReader(); r.onload = () => { c.logo = r.result; save(); logoBtn.textContent = 'Ganti logo'; }; r.readAsDataURL(f.file); } }, c.logo ? 'Ganti logo' : 'Pilih logo…');
    const dests = h('div.vdest', c.destinations.map((d) => h('div.vd',
      chk(d.name, d.enabled, (v) => { d.enabled = v; save(); }),
      h('input', { value: d.url, placeholder: 'URL server (rtmp://…)', oninput: (e) => { d.url = e.target.value.trim(); save(); } }),
      h('input', { type: 'password', value: d.key, placeholder: 'Stream key', oninput: (e) => { d.key = e.target.value.trim(); save(); } }))));
    const body = h('div.vpanel',
      h('div.vleft', mon, status, btns),
      h('div.vright',
        h('div.sec', h('h4', 'Susunan'),
          row('Mode', sel([['fit', 'Penuh + latar blur (grafis tetap utuh)'], ['crop', 'Potong 9:16 (memenuhi layar)']], c.mode, (v) => { c.mode = v; save(); modeVis(); })),
          cropRow, zoomRow,
          row('Judul atas', txt('top', 'mis. LIVE • Pengajian Akbar Malam Jumat')),
          row('Teks bawah', txt('bottom', 'mis. Follow & share — siaran langsung')),
          row('Warna judul', h('input', { type: 'color', value: c.topColor || '#ffffff', oninput: (e) => { c.topColor = e.target.value; save(); } }), logoBtn, c.logo ? h('button.btn', { onclick: (e) => { c.logo = ''; save(); e.target.remove(); logoBtn.textContent = 'Pilih logo…'; } }, 'Hapus logo') : null)),
        h('div.sec', h('h4', 'Kualitas'),
          row('Resolusi', sel([['1080', '1080×1920 (Full HD)'], ['720', '720×1280 (ringan)']], String(c.res), (v) => { c.res = +v; save(); })),
          row('Bitrate video', sel([['2500', '2.500 kbps'], ['4500', '4.500 kbps (disarankan)'], ['6000', '6.000 kbps'], ['8000', '8.000 kbps']], String(c.vbitrate), (v) => { c.vbitrate = +v; save(); }))),
        h('div.sec', h('h4', 'Tujuan live vertikal'), dests,
          h('p.muted', 'TikTok: TikTok LIVE Studio / Live Center → salin Server URL & Stream Key. Instagram: Live Producer di instagram.com. YouTube Shorts: buat live vertikal di YouTube Studio. Streaming utama (horizontal) tetap berjalan sendiri.'))));
    const m = KM.ui.modal(h('span', KI.el('phone'), ' Output Vertikal 9:16'), body, [{ label: 'Tutup', cls: 'pri' }], 'vert');
    m.onclose = () => { clearInterval(tick); V.panel = false; KM.changed('vert'); };
    modeVis(); upd();
  };
  V.toggle = () => V.open();
})(window.KM);
