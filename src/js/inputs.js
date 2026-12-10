/* KLM - jenis-jenis input (video, gambar, kamera, KLMCAM, layar, title, browser, dll) */
'use strict';
(function (KM) {

  function placeholder(inp, line1, line2) {
    const rt = inp.rt;
    if (!rt.ph) { rt.ph = document.createElement('canvas'); rt.ph.width = 640; rt.ph.height = 360; }
    const ic = window.KI ? KI.leading(line1) : null, t1 = window.KI ? KI.strip(line1) : line1;
    const img = ic ? KI.img(ic, '#8fb8ff', () => { rt.phKey = ''; }) : null;
    const key = line1 + '|' + line2 + '|' + (img && img.complete ? 1 : 0);
    if (rt.phKey !== key) {
      rt.phKey = key;
      const c = rt.ph.getContext('2d');
      const g = c.createRadialGradient(320, 150, 20, 320, 180, 420); g.addColorStop(0, '#1b2130'); g.addColorStop(1, '#0a0c10');
      c.fillStyle = g; c.fillRect(0, 0, 640, 360);
      c.strokeStyle = 'rgba(255,255,255,.06)'; c.lineWidth = 1;
      for (let x = 0; x <= 640; x += 40) { c.beginPath(); c.moveTo(x + .5, 0); c.lineTo(x + .5, 360); c.stroke(); }
      for (let y = 0; y <= 360; y += 40) { c.beginPath(); c.moveTo(0, y + .5); c.lineTo(640, y + .5); c.stroke(); }
      let ty = 196;
      if (img && img.complete) {
        c.fillStyle = 'rgba(61,139,255,.14)'; c.beginPath(); c.arc(320, 128, 44, 0, Math.PI * 2); c.fill();
        c.drawImage(img, 296, 104, 48, 48); ty = 222;
      }
      c.textAlign = 'center';
      c.fillStyle = '#eceff4'; c.font = '700 28px "Plus Jakarta Sans", "Segoe UI", Arial'; c.fillText(t1, 320, ty);
      // baris kedua dibungkus (maks. 3 baris) agar pesan panjang tidak terpotong di tepi kanvas
      c.fillStyle = '#8b94a5'; c.font = '500 19px "Plus Jakarta Sans", "Segoe UI", Arial';
      const lines = []; let cur = '';
      for (const w of String(line2 || '').split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (cur && c.measureText(t).width > 560) { lines.push(cur); cur = w; } else cur = t; }
      if (cur) lines.push(cur);
      if (lines.length > 3) { lines.length = 3; lines[2] = lines[2].replace(/\s*\S*$/, '') + '…'; }
      lines.forEach((l, i) => c.fillText(l, 320, ty + 34 + i * 25));
    }
    return { src: rt.ph, w: 640, h: 360 };
  }
  KM.placeholder = placeholder;

  // Video sumber ditempel ke wadah tersembunyi di dokumen: Chromium memperlakukan video yang terlepas dari DOM
  // dengan prioritas rendah (frame bisa tertunda/patah-patah). Wadah 2x2 px tetap "terlihat" sehingga decoding penuh.
  let pool = null;
  function mediaPool() {
    if (!pool || !pool.isConnected) {
      pool = document.createElement('div'); pool.id = 'mediaPool';
      pool.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:.01;pointer-events:none;z-index:-1';
      (document.body || document.documentElement).appendChild(pool);
    }
    return pool;
  }
  KM.mediaPool = mediaPool;
  function videoEl() {
    const v = document.createElement('video');
    v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.disablePictureInPicture = true;
    v.style.cssText = 'width:2px;height:2px';
    try { mediaPool().appendChild(v); } catch (e) {}
    return v;
  }
  function streamVideo(stream) {
    const v = videoEl(); v.muted = true; v.autoplay = true; v.srcObject = stream;
    v.play().catch(() => {});
    return v;
  }
  /** pemutar file video: maya (Tahap 2 — gambar & suara didekode mesin native) bila tersedia, elemen <video> biasa bila tidak */
  function mediaEl() { return KM.NMedia ? new KM.NMedia() : videoEl(); }
  function vSrc(inp) {
    const v = inp.type === 'list' ? inp.rt.v : inp.rt.el;
    if (v && (v.isNMedia || inp.type === 'stream') && KM.nengine && KM.nengine.mediaFrame && (v.isNMedia ? v.engine : !(v.readyState >= 2))) return KM.nengine.mediaFrame(inp); // frame dari mesin (tekstur bersama)
    if (!v || v.readyState < 2 || !v.videoWidth) return null;
    return { src: v.isNMedia ? v.realEl() : v, w: v.videoWidth, h: v.videoHeight };
  }

  // ---------- registri jenis input ----------
  const T = KM.inputTypes = {};

  T.colour = {
    label: 'Warna / Gradien', icon: '🎨',
    create(inp) {
      inp.opts = Object.assign({ color: '#1e3a8a', color2: '#0f172a', grad: 'none' }, inp.opts);
      inp.rt.canvas = document.createElement('canvas'); inp.rt.canvas.width = 640; inp.rt.canvas.height = 360;
      T.colour.paint(inp); inp.rt.ready = true;
    },
    paint(inp) {
      const c = inp.rt.canvas.getContext('2d'), o = inp.opts;
      let fill = o.color;
      if (o.grad === 'linear') { fill = c.createLinearGradient(0, 0, 640, 360); fill.addColorStop(0, o.color); fill.addColorStop(1, o.color2); }
      if (o.grad === 'radial') { fill = c.createRadialGradient(320, 180, 10, 320, 180, 380); fill.addColorStop(0, o.color); fill.addColorStop(1, o.color2); }
      c.fillStyle = fill; c.fillRect(0, 0, 640, 360);
    },
    source: (inp) => ({ src: inp.rt.canvas, w: 640, h: 360 })
  };

  T.bars = {
    label: 'Color Bars + Tone', icon: '📊',
    create(inp) {
      inp.opts = Object.assign({ tone: false }, inp.opts);
      const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720;
      const c = cv.getContext('2d');
      const top = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
      const mid = ['#0000c0', '#131313', '#c000c0', '#131313', '#00c0c0', '#131313', '#c0c0c0'];
      const bw = 1280 / 7;
      top.forEach((col, i) => { c.fillStyle = col; c.fillRect(i * bw, 0, bw + 1, 480); });
      mid.forEach((col, i) => { c.fillStyle = col; c.fillRect(i * bw, 480, bw + 1, 60); });
      ['#00214c', '#ffffff', '#32006a', '#131313'].forEach((col, i) => { c.fillStyle = col; c.fillRect(i * 1280 / 6 * 1.25, 540, 1280 / 6 * 1.25 + 1, 180); });
      c.fillStyle = '#131313'; c.fillRect(1280 / 6 * 5, 540, 1280 / 6, 180);
      c.fillStyle = '#fff'; c.font = 'bold 28px Segoe UI, Arial'; c.fillText('KLM', 1100, 700);
      inp.rt.canvas = cv; inp.rt.ready = true;
      if (inp.opts.tone) KM.audio && KM.audio.attachTone(inp);
    },
    source: (inp) => ({ src: inp.rt.canvas, w: 1280, h: 720 }),
    hasAudio: (inp) => !!inp.opts.tone
  };

  T.image = {
    label: 'Gambar / Foto / GIF', icon: '🖼️',
    create(inp) {
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => { inp.rt.ready = true; KM.changed('input'); };
      img.onerror = () => { inp.rt.err = 'Gagal memuat gambar'; };
      img.src = inp.opts.url;
      inp.rt.el = img;
    },
    source(inp) { const i = inp.rt.el; return i && i.complete && i.naturalWidth ? { src: i, w: i.naturalWidth, h: i.naturalHeight } : placeholder(inp, inp.title, inp.rt.err || 'Memuat…'); }
  };

  T.video = {
    label: 'Video', icon: '🎦', playable: true,
    create(inp) {
      inp.audio.auto = inp.audio.auto !== false;
      const v = mediaEl(); v.src = inp.opts.url; v.loop = !!inp.loop;
      v.playbackRate = inp.opts.speed || 1;
      v.addEventListener('loadeddata', () => { inp.rt.ready = true; KM.audio && KM.audio.attach(inp); if (inp.opts.markIn) v.currentTime = inp.opts.markIn; KM.changed('input'); });
      v.addEventListener('error', () => { inp.rt.err = 'Gagal memuat video'; KM.changed('input'); });
      v.addEventListener('timeupdate', () => {
        const mo = inp.opts.markOut;
        if (mo && v.currentTime >= mo) { if (inp.loop) v.currentTime = inp.opts.markIn || 0; else v.pause(); }
      });
      v.addEventListener('ended', () => KM.emit('input-ended', inp));
      inp.rt.el = v;
    },
    source: (inp) => vSrc(inp) || placeholder(inp, inp.title, inp.rt.err || 'Memuat video…'),
    hasAudio: () => true
  };

  T.audiofile = {
    label: 'File Audio (MP3/WAV)', icon: '🎵', playable: true,
    create(inp) {
      inp.audio.auto = false;
      // Tahap 2: suara file audio didekode mesin native (pemutar maya); elemen <audio> hanya bila mesin tidak bisa
      const a = KM.NMedia ? new KM.NMedia('audio') : new Audio(); a.crossOrigin = 'anonymous'; a.src = inp.opts.url; a.loop = !!inp.loop; a.preload = 'auto';
      a.addEventListener('loadeddata', () => { inp.rt.ready = true; KM.audio && KM.audio.attach(inp); KM.changed('input'); });
      a.addEventListener('ended', () => KM.emit('input-ended', inp));
      inp.rt.el = a;
    },
    source: (inp) => placeholder(inp, '🎵 ' + inp.title, 'Audio'),
    noVideo: true, hasAudio: () => true
  };

  T.list = {
    label: 'Daftar Putar (Video/Foto)', icon: '📃', playable: true,
    create(inp) {
      inp.opts = Object.assign({ items: [], imgDur: 5, loopList: true, shuffle: false }, inp.opts);
      inp.audio.auto = inp.audio.auto !== false;
      const v = mediaEl(); const img = new Image(); img.crossOrigin = 'anonymous';
      inp.rt.v = v; inp.rt.img = img; inp.rt.idx = -1; inp.rt.playing = false;
      v.addEventListener('ended', () => T.list.next(inp));
      v.addEventListener('loadeddata', () => { KM.audio && KM.audio.attach(inp); if (inp.rt.playing) v.play().catch(() => {}); });
      inp.rt.el = v;
      inp.rt.ready = true;
      T.list.go(inp, 0);
    },
    go(inp, i) {
      const items = inp.opts.items; if (!items.length) return;
      const rt = inp.rt;
      rt.idx = ((i % items.length) + items.length) % items.length;
      const it = items[rt.idx];
      rt.cur = it; rt.t0 = KM.now();
      if (it.kind === 'image') { rt.v.pause(); rt.img.src = it.url; }
      else { rt.v.src = it.url; rt.v.load(); if (rt.playing) rt.v.play().catch(() => {}); }
      KM.changed('input');
    },
    next(inp) {
      const rt = inp.rt, items = inp.opts.items;
      if (!items.length) return;
      if (inp.opts.shuffle) return T.list.go(inp, Math.floor(Math.random() * items.length));
      if (rt.idx + 1 >= items.length && !inp.opts.loopList) { rt.playing = false; return; }
      T.list.go(inp, rt.idx + 1);
    },
    prev(inp) { T.list.go(inp, inp.rt.idx - 1); },
    tick(inp) {
      const rt = inp.rt;
      if (rt.cur && rt.cur.kind === 'image' && rt.playing && KM.now() - rt.t0 > inp.opts.imgDur * 1000) T.list.next(inp);
    },
    source(inp) {
      const rt = inp.rt;
      if (!rt.cur) return placeholder(inp, inp.title, 'Daftar kosong — tambah file');
      if (rt.cur.kind === 'image') return rt.img.complete && rt.img.naturalWidth ? { src: rt.img, w: rt.img.naturalWidth, h: rt.img.naturalHeight } : null;
      return vSrc(inp);
    },
    hasAudio: () => true
  };

  T.camera = {
    label: 'Kamera / Capture Card', icon: '📷',
    async create(inp) {
      inp.opts = Object.assign({ deviceId: '', width: 1920, height: 1080, fps: 30, audioDeviceId: '' }, inp.opts);
      const o = inp.opts;
      const open = async () => {
        // mesin video native (Fase 3): kamera dibuka Media Foundation di GPU, frame datang sebagai tekstur bersama (VideoFrame)
        const N = KM.nengine;
        if (N && N.camUsable && N.camUsable() && !(inp.rt.nfail >= 3)) {
          try {
            let label = '';
            if (o.deviceId && o.deviceId !== 'klm-native-test') { try { const d = (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'videoinput' && x.deviceId === o.deviceId); label = (d && d.label) || ''; } catch (e) {} }
            // jalur biasa yang masih terbuka ditutup dulu (kamera USB umumnya tidak bisa dibuka dua aplikasi sekaligus)
            if (inp.rt.stream) { inp.rt.stream.getTracks().forEach((t) => t.stop()); inp.rt.stream = null; }
            if (inp.rt.el) { try { inp.rt.el.srcObject = null; inp.rt.el.remove(); } catch (e) {} inp.rt.el = null; }
            await N.camOpen(inp, label, o);
            if (inp.rt.gone) { N.camClose(inp); return; }
            if (o.audioDeviceId) {
              let nativeAud = false;
              if (N.audioWanted && N.audioWanted()) { // suara capture card ditangkap mesin native (Media Foundation)
                try { const d = (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'audioinput' && x.deviceId === o.audioDeviceId); if (d && d.label) { await N.camAudio(inp, d.label); nativeAud = true; } } catch (e) { console.warn('audio kamera native:', e.message); }
              }
              if (!nativeAud) { // jalur audio biasa
                const st = await navigator.mediaDevices.getUserMedia({ video: false, audio: { deviceId: { exact: o.audioDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).catch(() => null);
                if (st) { inp.rt.stream = st; KM.audio && KM.audio.attach(inp); }
              }
            }
            inp.rt.ready = true; inp.rt.err = ''; inp.rt.retry = 0; inp.rt.nfail = 0;
            KM.changed('input');
            return;
          } catch (e) {
            N.camClose(inp); inp.rt.nfail = (inp.rt.nfail || 0) + 1;
            console.warn('kamera native gagal, pakai jalur biasa:', e.message);
            if (inp.rt.nfail === 1) KM.toast('Kamera "' + inp.title + '" dibuka jalur biasa (mesin native: ' + e.message + ')', 'warn', 6000);
          }
        } else if (inp.rt.ncam && N) N.camClose(inp);
        // kamera yang sama dipakai lagi di input lain: pakai salinan stream yang sudah terbuka (perangkat tidak dibuka dua kali
        // dengan pengaturan berbeda → tidak patah-patah / saling mengganggu)
        const twin = KM.state.inputs.find((i) => i !== inp && i.type === 'camera' && i.rt.stream && (i.opts.deviceId || '') === (o.deviceId || '') && i.rt.stream.getVideoTracks().some((t) => t.readyState === 'live'));
        let st;
        if (twin && o.deviceId) { st = new MediaStream(twin.rt.stream.getVideoTracks().map((t) => t.clone())); inp.rt.shared = twin.id; }
        else {
          st = await navigator.mediaDevices.getUserMedia({
            video: { deviceId: o.deviceId ? { exact: o.deviceId } : undefined, width: { ideal: o.width }, height: { ideal: o.height }, frameRate: { ideal: o.fps } },
            audio: o.audioDeviceId ? { deviceId: { exact: o.audioDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false
          });
        }
        if (inp.rt.gone) { st.getTracks().forEach((t) => t.stop()); return; }
        if (inp.rt.el) { try { inp.rt.el.srcObject = null; inp.rt.el.remove(); } catch (e) {} }
        inp.rt.stream = st; inp.rt.el = streamVideo(st); inp.rt.ready = true; inp.rt.err = ''; inp.rt.retry = 0;
        // kabel tercabut / perangkat direbut aplikasi lain → coba buka lagi otomatis
        const vt = st.getVideoTracks()[0];
        if (vt) vt.addEventListener('ended', () => { if (inp.rt.gone || inp.rt.stream !== st) return; inp.rt.err = 'Kamera terputus — menyambung ulang…'; KM.changed('input'); again(); });
        if (st.getAudioTracks().length) KM.audio && KM.audio.attach(inp);
        KM.changed('input');
      };
      const again = () => { clearTimeout(inp.rt.retryT); if (inp.rt.gone) return; inp.rt.retry = (inp.rt.retry || 0) + 1; inp.rt.retryT = setTimeout(() => open().catch(() => again()), Math.min(1500 * inp.rt.retry, 8000)); };
      inp.rt.reopen = () => { inp.rt.retry = 0; again(); };
      try { await open(); }
      catch (e) { inp.rt.err = 'Kamera gagal: ' + e.name + (e.name === 'NotReadableError' ? ' (dipakai aplikasi lain?)' : ''); KM.changed('input'); if (e.name !== 'NotAllowedError' && e.name !== 'NotFoundError' && e.name !== 'OverconstrainedError') again(); }
    },
    destroy(inp) { inp.rt.gone = true; clearTimeout(inp.rt.retryT); if (inp.rt.ncam && KM.nengine) KM.nengine.camClose(inp); },
    source: (inp) => (inp.rt.ncam && KM.nengine ? KM.nengine.camSrc(inp.rt.ncam) || placeholder(inp, inp.title, KM.nengine.camErr(inp.rt.ncam) || 'Membuka kamera (mesin native)…') : vSrc(inp) || placeholder(inp, inp.title, inp.rt.err || 'Membuka kamera…')),
    hasAudio: (inp) => !!(inp.rt.nAudio || (inp.rt.stream && inp.rt.stream.getAudioTracks().length) || (inp.rt.ncam && KM.nengine && KM.nengine.audioIdOf && KM.nengine.audioIdOf(inp))) // suara capture card dicampur mesin (PCM tidak lagi ke tampilan)
  };

  T.audio = {
    label: 'Mic / Audio Device', icon: '🎤',
    async create(inp) {
      inp.opts = Object.assign({ deviceId: '', processing: false }, inp.opts);
      try {
        const p = !!inp.opts.processing;
        const st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: inp.opts.deviceId ? { exact: inp.opts.deviceId } : undefined, echoCancellation: p, noiseSuppression: p, autoGainControl: p, channelCount: 2 }, video: false });
        inp.rt.stream = st; inp.rt.ready = true; KM.audio && KM.audio.attach(inp); KM.changed('input');
      } catch (e) { inp.rt.err = 'Mic gagal: ' + e.name; KM.changed('input'); }
    },
    source: (inp) => placeholder(inp, '🎤 ' + inp.title, inp.rt.err || 'Input audio'),
    noVideo: true, hasAudio: () => true
  };

  T.screen = {
    label: 'Tangkap Layar / Jendela', icon: '🖥️',
    async create(inp) {
      inp.opts = Object.assign({ sourceId: '', sysAudio: false, pcAudio: false, fps: 30 }, inp.opts);
      // Tahap 2: layar/jendela ditangkap mesin native saja; peramban hanya menangkap bila mesin tidak bisa (dicek tiap detik)
      inp.rt.scrT = setInterval(() => { if (inp.rt.gone) return clearInterval(inp.rt.scrT); T.screen.sync(inp); }, 1000);
      // suara PC tanpa suara KLM sendiri (Miracast: suara HP) — helper Windows, tanpa gema
      if (inp.opts.pcAudio && KM.mirror && KM.mirror.pcAudioStart) KM.mirror.pcAudioStart(inp);
      await T.screen.sync(inp);
    },
    async sync(inp) {
      const rt = inp.rt, eng = !!(KM.isElectron && KM.nengine && KM.nengine.engScreen && KM.nengine.engScreen(inp));
      if (eng) {
        if (rt.stream) { try { rt.stream.getTracks().forEach((t) => t.stop()); } catch (e) {} rt.stream = null; rt.el = null; }
        if (!rt.engCap) { rt.engCap = true; rt.ready = true; rt.err = ''; KM.changed('input'); }
        return;
      }
      if (rt.stream || rt.capBusy || (rt.capNext && performance.now() < rt.capNext)) return;
      rt.engCap = false; rt.capBusy = true;
      try {
        let st;
        if (KM.isElectron && inp.opts.sourceId) {
          st = await navigator.mediaDevices.getUserMedia({
            audio: inp.opts.sysAudio && inp.opts.sourceId.startsWith('screen') ? { mandatory: { chromeMediaSource: 'desktop' } } : false,
            video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: inp.opts.sourceId, maxWidth: 1920, maxHeight: 1080, maxFrameRate: inp.opts.fps } }
          });
        } else {
          st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: inp.opts.fps }, audio: !!inp.opts.sysAudio });
        }
        if (rt.gone) { st.getTracks().forEach((t) => t.stop()); return; }
        inp.rt.stream = st; inp.rt.el = streamVideo(st); inp.rt.ready = true;
        if (st.getAudioTracks().length) KM.audio && KM.audio.attach(inp);
        KM.changed('input');
      } catch (e) { inp.rt.err = 'Capture gagal: ' + e.name; rt.capNext = performance.now() + (KM.isElectron ? 5000 : 1e12); KM.changed('input'); } // versi web: jangan tanya ulang
      rt.capBusy = false;
    },
    destroy(inp) { inp.rt.gone = true; clearInterval(inp.rt.scrT); if (inp.rt.stream) { try { inp.rt.stream.getTracks().forEach((t) => t.stop()); } catch (e) {} } if (inp.opts.pcAudio && KM.mirror) KM.mirror.pcAudioStop(inp); },
    source: (inp) => vSrc(inp) || placeholder(inp, inp.title, inp.rt.err || (inp.rt.engCap ? 'Ditangkap mesin native' : 'Memulai capture…')),
    hasAudio: (inp) => !!(inp.rt.pcmNode || inp.opts.pcAudio || (inp.rt.stream && inp.rt.stream.getAudioTracks().length))
  };

  /** zoom digital (dari HP tanpa zoom hardware): potong bagian tengah sumber ke kanvas seukuran potongan.
   *  Dipakai semua jalur (Program, Preview, thumbnail, latar AI, chroma) karena dilakukan di tingkat sumber. */
  // zoom digital dihaluskan (jalur kanvas; jalur native menghaluskan di mesin): nilai meluncur ke target dari HP (~90 ms)
  function dzEase(rt) {
    const t = performance.now(), dt = Math.min(100, Math.max(0, t - (rt.dzAt || t))); rt.dzAt = t;
    const w = Math.max(1, rt.dzoom || 1); let c = Math.max(1, rt.dzCur || 1);
    c = Math.exp(Math.log(c) + (Math.log(w) - Math.log(c)) * (1 - Math.exp(-dt / 90)));
    if (Math.abs(Math.log(c / w)) < 0.0015) c = w;
    rt.dzCur = c; return c;
  }
  function digitalZoom(inp, s, z) {
    const rt = inp.rt, sw = Math.max(2, Math.round(s.w / z)), sh = Math.max(2, Math.round(s.h / z));
    let c = rt.dzCanvas;
    if (!c) { c = rt.dzCanvas = document.createElement('canvas'); rt.dzCtx = c.getContext('2d'); }
    if (c.width !== sw || c.height !== sh) { c.width = sw; c.height = sh; }
    try { rt.dzCtx.drawImage(s.src, (s.w - sw) / 2, (s.h - sh) / 2, sw, sh, 0, 0, sw, sh); } catch (e) { return s; }
    return { src: c, w: sw, h: sh };
  }

  T.klmcam = {
    label: 'KLMCAM (Kamera HP)', icon: '📱',
    create(inp) {
      inp.opts = Object.assign({ slot: 1, quality: '1080p30', bitrate: 6000, audio: true }, inp.opts);
      inp.rt.ready = true;
      KM.link && KM.link.bindCams();
    },
    setStream(inp, stream) {
      if (inp.rt.el) { try { inp.rt.el.srcObject = null; inp.rt.el.remove(); } catch (e) {} }
      if (!stream) inp.rt.dzoom = 1; // HP berikutnya mengirim nilai zoom-nya sendiri
      inp.rt.stream = stream;
      inp.rt.el = stream ? streamVideo(stream) : null;
      if (stream && stream.getAudioTracks().length) KM.audio && KM.audio.attach(inp, true);
      KM.changed('input');
    },
    source(inp) {
      const v = vSrc(inp);
      if (v) { const z = dzEase(inp.rt); if (z > 1.001) return digitalZoom(inp, v, z); }
      return v || placeholder(inp, '📱 KLMCAM #' + inp.opts.slot, inp.rt.host ? 'Tayang lewat mesin native (proses kamera terpisah)' : inp.rt.camId ? 'Menyambung…' : 'Menunggu HP dengan slot ' + inp.opts.slot);
    },
    hasAudio: (inp) => !!(inp.rt.stream && inp.rt.stream.getAudioTracks().length) || !!(inp.rt.host && inp.rt.nAudio)
  };

  T.call = {
    label: 'KLM Call (Tamu jarak jauh)', icon: '📞',
    create(inp) {
      inp.opts = Object.assign({ slot: 1, quality: '720p30', bitrate: 2500, audio: true }, inp.opts);
      inp.rt.ready = true;
      KM.link && KM.link.bindCams();
    },
    setStream(inp, stream) { KM.inputTypes.klmcam.setStream(inp, stream); },
    source(inp) { return vSrc(inp) || placeholder(inp, '📞 KLM Call #' + inp.opts.slot, inp.rt.host ? 'Tayang lewat mesin native (proses kamera terpisah)' : inp.rt.camId ? 'Menyambung…' : 'Menunggu tamu (link /call)'); },
    hasAudio: (inp) => !!(inp.rt.stream && inp.rt.stream.getAudioTracks().length) || !!(inp.rt.host && inp.rt.nAudio)
  };

  T.title = {
    label: 'Title Cepat (Kanvas)', icon: '🅃',
    create(inp) { KM.titles.init(inp); inp.rt.ready = true; },
    source: (inp) => ({ src: inp.rt.canvas, w: inp.rt.canvas.width, h: inp.rt.canvas.height }),
    tick: (inp, t) => KM.titles.render(inp, t)
  };

  T.browser = {
    label: 'Web Browser', icon: '🌐',
    async create(inp) {
      inp.opts = Object.assign({ url: 'https://www.google.com', width: 1280, height: 720 }, inp.opts);
      if (!KM.isElectron) { inp.rt.err = 'Hanya di versi PC (.exe)'; return; }
      // mesin video native menyala: halaman dirender offscreen di GPU (tanpa tangkap layar) → mesin native & mixer
      if (KM.nengine && KM.nengine.osrWanted && KM.nengine.osrWanted()) {
        try {
          const r = await window.klm.invoke('browser:open', { url: inp.opts.url, width: inp.opts.width, height: inp.opts.height, osr: true });
          inp.rt.winId = r.winId; inp.rt.osr = true; inp.rt.ready = true; KM.changed('input'); return;
        } catch (e) { console.warn('browser offscreen gagal, pakai jalur biasa', e); }
      }
      try {
        const r = await window.klm.invoke('browser:open', { url: inp.opts.url, width: inp.opts.width, height: inp.opts.height });
        inp.rt.winId = r.winId;
        await new Promise((res) => setTimeout(res, 600));
        const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: r.sourceId, maxWidth: inp.opts.width, maxHeight: inp.opts.height, maxFrameRate: 30 } } });
        inp.rt.stream = st; inp.rt.el = streamVideo(st); inp.rt.ready = true; KM.changed('input');
      } catch (e) { inp.rt.err = 'Browser gagal: ' + e.message; KM.changed('input'); }
    },
    destroy(inp) { if (inp.rt.winId) window.klm.invoke('browser:close', inp.rt.winId); if (inp.rt.osrF) { try { inp.rt.osrF.vf.close(); inp.rt.osrF.imp.release(); } catch (e) {} inp.rt.osrF = null; } },
    source: (inp) => (inp.rt.osr ? (inp.rt.osrF ? { src: inp.rt.osrF.vf, w: inp.rt.osrF.vf.displayWidth, h: inp.rt.osrF.vf.displayHeight } : placeholder(inp, '🌐 ' + inp.title, 'Memuat halaman…')) : vSrc(inp) || placeholder(inp, '🌐 ' + inp.title, inp.rt.err || 'Memuat halaman…'))
  };

  T.replay = {
    label: 'Instant Replay', icon: '⏪',
    create(inp) { inp.rt.ready = true; },
    source: (inp) => (KM.replay && KM.replay.source(inp)) || placeholder(inp, '⏪ Replay', 'Belum ada event replay')
  };

  T.virtualset = {
    label: 'Virtual Set (multi kamera)', icon: '🏛️',
    create(inp) {
      const o = inp.opts = Object.assign({ bgKind: 'style', bg: 'aurora', colour: '#101820', bgUrl: '', bgPath: '', bgLoop: true, bgDim: 0, fgUrl: '', caption: '' }, inp.opts);
      if (o.camId) { // virtual set versi lama (1 kamera) → jadi kotak biasa
        const sc = o.camScale || 0.8;
        inp.layers.push({ on: true, inputId: o.camId, x: (o.camX || 0.5) - sc / 2, y: (o.camY || 0.58) - sc / 2, w: sc, h: sc, fit: 'fit', zoom: 1, px: 0, py: 0 });
        delete o.camId; delete o.camX; delete o.camY; delete o.camScale;
      }
      inp.pos.fit = 'fill';
      inp.rt.canvas = document.createElement('canvas');
      inp.rt.canvas.width = 1920; inp.rt.canvas.height = 1080;
      KM.virtualSets.apply(inp); inp.rt.ready = true;
    },
    destroy(inp) { KM.virtualSets.release(inp); },
    source(inp) {
      const rt = inp.rt, o = inp.opts;
      if (o.bgKind === 'none') return null;
      if (o.bgKind === 'video' && rt.bgVid && rt.bgVid.readyState >= 2 && rt.bgVid.videoWidth) { if (rt.bgVid.paused) rt.bgVid.play().catch(() => {}); return { src: rt.bgVid, w: rt.bgVid.videoWidth, h: rt.bgVid.videoHeight }; }
      if (o.bgKind === 'image' && rt.bgImg && rt.bgImg.complete && rt.bgImg.naturalWidth) return { src: rt.bgImg, w: rt.bgImg.naturalWidth, h: rt.bgImg.naturalHeight };
      return { src: rt.canvas, w: 1920, h: 1080 };
    }
  };

  T.urlvideo = {
    label: 'Video dari URL', icon: '🔗', playable: true,
    create(inp) { T.video.create(inp); },
    source: (inp) => T.video.source(inp), hasAudio: () => true
  };

  // ---------- STREAM MASUK: RTMP / SRT / RTSP / HLS / UDP / NDI (via hub ffmpeg → fMP4 → MSE) ----------
  const post = (url, body) => fetch(url, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json()).catch((e) => ({ ok: false, msg: e.message }));
  T.stream = {
    label: 'Stream Masuk (RTMP/SRT/RTSP/NDI)', icon: '📡',
    create(inp) {
      inp.opts = Object.assign({ source: 'url', url: '', listen: false, mode: 'copy', latency: 120, maxLag: 0.6, ndiName: '', ndiLow: false }, inp.opts);
      inp.audio.auto = inp.audio.auto !== false;
      inp.autoPause = false;
      const v = videoEl(); v.autoplay = true; inp.rt.el = v;
      v.addEventListener('loadeddata', () => { inp.rt.ready = true; KM.audio && KM.audio.attach(inp); KM.changed('input'); });
      inp.rt.status = 'menyambung'; inp.rt.gen = 0;
      T.stream.start(inp);
    },
    async start(inp) {
      const o = inp.opts;
      const r = await post('/hub/in/start', { id: inp.id, url: o.url, listen: !!o.listen, mode: o.mode, latency: o.latency, source: o.source === 'ndi' ? 'ndi' : 'url', ndiName: o.ndiName, ndiLow: o.ndiLow });
      if (!r.ok) { inp.rt.err = r.msg || 'Hub media tidak tersedia'; KM.changed('input'); }
      T.stream.ensurePoll();
    },
    destroy(inp) { post('/hub/in/stop', { id: inp.id }); if (inp.rt.abort) inp.rt.abort.abort(); },
    restart(inp) { if (inp.rt.abort) inp.rt.abort.abort(); inp.rt.gen = 0; inp.rt.err = ''; T.stream.start(inp); },
    ensurePoll() {
      if (T.stream._poll) return;
      T.stream._poll = setInterval(async () => {
        const list = KM.state.inputs.filter((i) => i.type === 'stream');
        if (!list.length) { clearInterval(T.stream._poll); T.stream._poll = null; return; }
        let st; try { st = await (await fetch('/hub/in/status')).json(); } catch (e) { return; }
        for (const inp of list) {
          const s = st[inp.id]; if (!s) continue;
          if (inp.rt.status !== s.status) { inp.rt.status = s.status; KM.changed('input'); }
          inp.rt.log = s.log;
          // mesin tidak lagi bisa (mati lama / galat) → aliran dibuka peramban lagi (MSE); mesin siap lagi → MSE dilepas
          const eng = !!(KM.nengine && KM.nengine.engStream && KM.nengine.engStream(inp));
          if (inp.rt.gen > 0 && ((inp.rt.mse === false && !eng) || (inp.rt.mse === true && eng))) { if (eng) { try { inp.rt.el.removeAttribute('src'); inp.rt.el.load(); } catch (e) {} } inp.rt.gen = 0; }
          if (s.codec && s.gen !== inp.rt.gen) T.stream.attach(inp, s.codec, s.gen);
        }
      }, 700);
    },
    attach(inp, codec, gen) {
      const rt = inp.rt, v = rt.el;
      rt.gen = gen;
      // Tahap 2: aliran masuk didekode mesin native saja (dulu juga dibuka peramban lewat MSE = dekode ganda)
      if (KM.nengine && KM.nengine.engStream && KM.nengine.engStream(inp)) { if (rt.abort) rt.abort.abort(); rt.abort = null; rt.mse = false; return; }
      rt.mse = true;
      if (rt.abort) rt.abort.abort();
      const mime = 'video/mp4; codecs="' + codec + '"';
      if (!window.MediaSource || !MediaSource.isTypeSupported(mime)) { rt.err = 'Codec ' + codec + ' tidak didukung — pilih mode "Transcode"'; KM.changed('input'); return; }
      rt.err = '';
      const ms = new MediaSource();
      const ctrl = new AbortController(); rt.abort = ctrl;
      v.src = URL.createObjectURL(ms);
      ms.addEventListener('sourceopen', async () => {
        let sb;
        try { sb = ms.addSourceBuffer(mime); } catch (e) { rt.err = e.message; return; }
        const q = [];
        const pump = () => {
          if (sb.updating || !q.length || ms.readyState !== 'open') return;
          try { sb.appendBuffer(q.shift()); } catch (e) { if (e.name === 'QuotaExceededError') trim(true); }
        };
        const trim = (force) => {
          if (sb.updating || !v.buffered.length) return;
          const start = v.buffered.start(0), cur = v.currentTime;
          if (cur - start > (force ? 2 : 12)) { try { sb.remove(start, cur - 1); } catch (e) {} }
        };
        sb.addEventListener('updateend', () => { trim(false); pump(); });
        try {
          const res = await fetch('/hub/in/data/' + inp.id, { signal: ctrl.signal });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const reader = res.body.getReader();
          v.play().catch(() => {});
          for (;;) {
            const { done, value } = await reader.read(); if (done) break;
            q.push(value); if (q.length > 200) q.splice(0, q.length - 50);
            pump();
          }
        } catch (e) { /* dibatalkan / terputus */ }
        if (rt.abort === ctrl) rt.gen = -1; // paksa sambung ulang pada poll berikut
      }, { once: true });
    },
    /** jaga latensi rendah: kejar ujung buffer */
    tick(inp) {
      const v = inp.rt.el; if (!v || !v.buffered || !v.buffered.length) return;
      const end = v.buffered.end(v.buffered.length - 1), lag = end - v.currentTime, max = inp.opts.maxLag || 0.6;
      if (lag > max + 1.2) { v.currentTime = Math.max(0, end - 0.15); v.playbackRate = 1; }
      else if (lag > max) { if (v.playbackRate !== 1.1) v.playbackRate = 1.1; }
      else if (v.playbackRate !== 1) v.playbackRate = 1;
      if (v.paused && v.readyState >= 2) v.play().catch(() => {});
    },
    source(inp) {
      return vSrc(inp) || placeholder(inp, '📡 ' + inp.title, inp.rt.err || ({ menunggu: 'Menunggu kiriman stream…', menyambung: 'Menyambung…', terputus: 'Terputus — mencoba lagi…', error: 'Error: ' + (inp.rt.log || '').split('\n').filter(Boolean).pop() }[inp.rt.status] || inp.rt.status || ''));
    },
    hasAudio: () => true
  };

  // ---------- Virtual set: latar (gaya prosedural offline / warna / gambar / video loop) ----------
  const VS_PAL = {
    aurora: ['#070b16', '#14224a', '#ff7a1a', '#3ec6ff'], malam: ['#05070c', '#131a26', '#5b8cff', '#9aa7bd'], emas: ['#120c04', '#3a2608', '#f5c451', '#fff3d1'],
    zamrud: ['#03130e', '#0c3b2b', '#34d399', '#d4af37'], magenta: ['#12041a', '#3b0f55', '#f472b6', '#7dd3fc'], merah: ['#140506', '#4a0d12', '#ff4b3e', '#ffb11f'],
    'studio-biru': ['#061a3a', '#0b3d91', '#38bdf8', '#e2e8f0'], 'studio-hijau': ['#04241a', '#0f5132', '#d4af37', '#ecfdf5'], panggung: ['#14041f', '#4c1d95', '#f472b6', '#fdf4ff'], talkshow: ['#1f1208', '#7c2d12', '#fbbf24', '#fff7ed']
  };
  KM.virtualSets = {
    presets: { aurora: 'Aurora (biru–jingga)', malam: 'Malam (gelap netral)', emas: 'Emas elegan', zamrud: 'Zamrud islami', magenta: 'Magenta panggung', merah: 'Merah berita',
      'studio-biru': 'Studio berita biru (meja)', 'studio-hijau': 'Studio islami hijau (meja)', panggung: 'Panggung acara (meja)', talkshow: 'Talkshow hangat (meja)' },
    /** gambar latar gaya ke canvas mana pun (dipakai juga untuk miniatur template) */
    paintTo(cv, o) {
      const c = cv.getContext('2d'), W = cv.width, H = cv.height, k = W / 1920;
      c.save(); c.setTransform(k, 0, 0, H / 1080, 0, 0);
      if (o.bgKind === 'colour') { c.fillStyle = o.colour || '#101820'; c.fillRect(0, 0, 1920, 1080); c.restore(); return; }
      const pal = VS_PAL[o.bg] || VS_PAL.aurora, studio = /^studio|panggung|talkshow/.test(o.bg || '');
      let g = c.createLinearGradient(0, 0, 0, 1080); g.addColorStop(0, pal[1]); g.addColorStop(1, pal[0]);
      c.fillStyle = g; c.fillRect(0, 0, 1920, 1080);
      if (!studio) {
        // cahaya lembut + garis diagonal halus + lantai kilap: netral di belakang kotak kamera
        const blob = (x, y, r, col, a) => { const q = c.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, col); q.addColorStop(1, 'rgba(0,0,0,0)'); c.globalAlpha = a; c.fillStyle = q; c.fillRect(x - r, y - r, r * 2, r * 2); c.globalAlpha = 1; };
        blob(260, 120, 900, pal[2], 0.30); blob(1700, 980, 1000, pal[3], 0.22); blob(1500, 60, 520, pal[3], 0.14);
        c.globalAlpha = 0.06; c.strokeStyle = '#fff'; c.lineWidth = 2;
        for (let i = -12; i < 34; i++) { c.beginPath(); c.moveTo(i * 90, 0); c.lineTo(i * 90 + 620, 1080); c.stroke(); }
        c.globalAlpha = 1;
        g = c.createLinearGradient(0, 860, 0, 1080); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)'); c.fillStyle = g; c.fillRect(0, 860, 1920, 220);
        g = c.createLinearGradient(0, 0, 1920, 0); g.addColorStop(0, pal[2]); g.addColorStop(1, pal[3]); c.fillStyle = g; c.globalAlpha = 0.9; c.fillRect(0, 1066, 1920, 14); c.globalAlpha = 1;
        if (o.caption) { c.fillStyle = 'rgba(255,255,255,.92)'; c.font = '800 44px "Plus Jakarta Sans", "Segoe UI", Arial'; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(o.caption, 70, 1036); }
        c.restore(); return;
      }
      c.globalAlpha = 0.18; c.fillStyle = pal[2];
      for (let i = 0; i < 8; i++) c.fillRect(80 + i * 230, 120, 180, 520);
      c.globalAlpha = 1;
      c.fillStyle = '#000'; c.fillRect(1240, 160, 560, 320);
      g = c.createLinearGradient(1240, 160, 1800, 480); g.addColorStop(0, pal[2]); g.addColorStop(1, pal[1]);
      c.fillStyle = g; c.globalAlpha = 0.85; c.fillRect(1250, 170, 540, 300); c.globalAlpha = 1;
      c.fillStyle = pal[3]; c.font = 'bold 54px Segoe UI, Arial'; c.textAlign = 'center';
      c.fillText(o.caption || 'KLM STUDIO', 1520, 340);
      g = c.createLinearGradient(0, 760, 0, 1080); g.addColorStop(0, pal[1]); g.addColorStop(1, '#000');
      c.fillStyle = g; c.fillRect(0, 760, 1920, 320);
      c.strokeStyle = pal[2]; c.globalAlpha = 0.35; c.lineWidth = 3;
      for (let i = -10; i < 20; i++) { c.beginPath(); c.moveTo(960 + i * 40, 760); c.lineTo(960 + i * 200, 1080); c.stroke(); }
      c.globalAlpha = 1;
      c.fillStyle = pal[0]; c.beginPath(); c.moveTo(420, 820); c.lineTo(1500, 820); c.lineTo(1400, 1080); c.lineTo(520, 1080); c.closePath(); c.fill();
      c.fillStyle = pal[2]; c.fillRect(420, 812, 1080, 14);
      c.restore();
    },
    paint(inp) { this.paintTo(inp.rt.canvas, inp.opts); },
    release(inp) {
      const rt = inp.rt;
      if (rt.bgVid) { try { rt.bgVid.pause(); rt.bgVid.removeAttribute('src'); rt.bgVid.load(); rt.bgVid.remove(); } catch (e) {} rt.bgVid = null; }
      rt.bgImg = null; rt.fg = null;
    },
    /** pasang latar sesuai opsi (dipanggil saat dibuat & tiap kali latar diganti) */
    apply(inp) {
      const rt = inp.rt, o = inp.opts;
      this.release(inp); rt.err = '';
      this.paint(inp);
      if (o.bgKind === 'image' && o.bgUrl) { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => KM.changed('input'); i.onerror = () => { rt.err = 'Gambar latar gagal dimuat'; KM.changed('input'); }; i.src = o.bgUrl; rt.bgImg = i; }
      if (o.bgKind === 'video' && o.bgUrl) {
        const v = videoEl(); v.muted = true; v.loop = o.bgLoop !== false; v.src = o.bgUrl;
        v.addEventListener('loadeddata', () => { v.play().catch(() => {}); KM.changed('input'); });
        v.addEventListener('error', () => { rt.err = 'Video latar gagal dimuat'; KM.changed('input'); });
        rt.bgVid = v;
      }
      if (o.fgUrl) { const f = new Image(); f.crossOrigin = 'anonymous'; f.onload = () => KM.changed('input'); f.src = o.fgUrl; rt.fg = f; }
      KM.changed('input');
    }
  };

  // ---------- manajer input ----------
  function defaults(type) {
    return {
      id: KM.uid(), type, title: '', opts: {},
      pos: { x: 0, y: 0, zoom: 1, cropL: 0, cropR: 0, cropT: 0, cropB: 0, rot: 0, fit: 'fit' },
      cc: { on: false, bri: 0, con: 1, sat: 1, hue: 0, gam: 1, lut: '', lutAmt: 1, sharp: 0, exp: 0, temp: 0, tint: 0 },
      key: { on: false, color: '#00ff00', sim: 0.4, smooth: 0.08, spill: 0.1, lumaOn: false, lumaLo: 0.05, lumaHi: 0.15 },
      layers: [],
      audio: { vol: 100, gain: 0, mute: false, pan: 0, M: true, A: false, B: false, auto: false, solo: false, delay: 0,
        eq: { on: false, low: 0, mid: 0, high: 0 }, comp: { on: false, thr: -24, ratio: 4 }, gate: { on: false, thr: -50 } },
      autoPlay: true, autoPause: true, autoRestart: false, loop: false,
      color: '', rt: {}
    };
  }

  KM.inputs = {
    defaults,
    create(type, data) {
      const t = T[type]; if (!t) throw new Error('Jenis input tidak dikenal: ' + type);
      if (KM.license && KM.license.locked(type)) { // fitur premium tanpa lisensi (UTC Acara, UTC Score, Mirroring HP, KLMCAM)
        if (!KM.license._quiet) KM.license.require(type);
        const e = new Error((KM.license.FEAT[type] || type) + ' memerlukan lisensi KLM'); e.locked = true; throw e;
      }
      const d = defaults(type);
      const inp = Object.assign(d, KM.deepClone(data || {}), { rt: {} });
      inp.pos = Object.assign(defaults(type).pos, (data && data.pos) || {});
      inp.audio = Object.assign(defaults(type).audio, (data && data.audio) || {});
      inp.cc = Object.assign(defaults(type).cc, (data && data.cc) || {}); // sesi lama: kolom LUT / ketajaman / eksposur ditambahkan
      if (!inp.title) inp.title = t.label;
      KM.state.inputs.push(inp);
      try { const r = t.create(inp); if (r && r.catch) r.catch((e) => console.error(e)); } catch (e) { console.error(e); inp.rt.err = e.message; }
      if (!KM.state.previewId) KM.state.previewId = inp.id;
      if (!KM.state.programId && KM.state.inputs.length === 1) KM.state.programId = inp.id;
      KM.changed('inputs');
      return inp;
    },
    remove(inp) {
      const S = KM.state; inp = KM.getInput(inp); if (!inp) return;
      const t = T[inp.type];
      try { t.destroy && t.destroy(inp); } catch (e) {}
      try { KM.seg && KM.seg.release(inp); } catch (e) {}
      const rt = inp.rt;
      if (rt.stream) rt.stream.getTracks().forEach((tr) => tr.stop());
      if (rt.el) { try { rt.el.pause && rt.el.pause(); rt.el.removeAttribute('src'); rt.el.srcObject = null; rt.el.load && rt.el.load(); rt.el.remove && rt.el.remove(); } catch (e) {} }
      KM.audio && KM.audio.detach(inp);
      S.inputs.splice(S.inputs.indexOf(inp), 1);
      S.inputs.forEach((o) => { if (o.type === 'virtualset') o.layers.forEach((l) => { if (l.inputId === inp.id) l.inputId = ''; }); else o.layers = o.layers.filter((l) => l.inputId !== inp.id); }); // kotak virtual set tetap ada (kosong)
      if (S.previewId === inp.id) S.previewId = S.inputs[0] ? S.inputs[0].id : null;
      if (S.programId === inp.id) S.programId = null;
      S.overlays.forEach((o) => { if (o.inputId === inp.id) { o.inputId = null; o.phase = 'off'; } });
      KM.changed('inputs');
    },
    move(inp, dir) {
      const arr = KM.state.inputs, i = arr.indexOf(inp), j = i + dir;
      if (j < 0 || j >= arr.length) return;
      arr.splice(i, 1); arr.splice(j, 0, inp); KM.changed('inputs');
    },
    duplicate(inp) {
      const d = KM.inputs.serialize(inp); delete d.id; d.title = inp.title + ' (salin)';
      return KM.inputs.create(inp.type, d);
    },
    serialize(inp) {
      const o = {};
      for (const k in inp) if (k !== 'rt') o[k] = KM.deepClone(inp[k]);
      if (o.opts && o.opts.url && o.opts.url.startsWith('blob:')) o.opts.url = '';
      if (o.opts) for (const k of ['bgUrl', 'fgUrl']) if (typeof o.opts[k] === 'string' && o.opts[k].startsWith('blob:')) o.opts[k] = '';
      if (o.opts && o.opts.items) o.opts.items = o.opts.items.filter((i) => !i.url.startsWith('blob:'));
      return o;
    },
    source(inp) {
      const t = T[inp.type];
      try { return t.source(inp); } catch (e) { return null; }
    },
    hasAudio(inp) { const t = T[inp.type]; return !!(t.hasAudio && t.hasAudio(inp)); },
    isPlayable(inp) { return !!T[inp.type].playable; },
    media(inp) { const r = inp && inp.rt; if (!r) return null; return inp.type === 'list' ? r.v : r.el; }, // input yang sedang dimuat ulang (tanpa rt) → bukan galat render
    play(inp) {
      inp = KM.getInput(inp); if (!inp) return;
      if (inp.type === 'list') { inp.rt.playing = true; if (inp.rt.cur && inp.rt.cur.kind !== 'image') inp.rt.v.play().catch(() => {}); inp.rt.t0 = KM.now(); }
      else if (inp.type === 'replay') KM.replay && KM.replay.play();
      else {
        const m = KM.inputs.media(inp), p = KM.inputs.pos(inp);
        if (p && (p.t < p.a - 0.1 || p.t >= p.b - 0.05)) m.currentTime = p.a; // di luar rentang Mark In/Out (atau sudah di akhir) → mulai dari awal
        if (m && m.play) m.play().catch(() => {});
      }
      KM.changed('play');
    },
    pause(inp) {
      inp = KM.getInput(inp); if (!inp) return;
      if (inp.type === 'list') { inp.rt.playing = false; inp.rt.v.pause(); }
      else if (inp.type === 'replay') KM.replay && KM.replay.pause();
      else { const m = KM.inputs.media(inp); if (m && m.pause) m.pause(); }
      KM.changed('play');
    },
    isPlaying(inp) {
      if (inp.type === 'list') return !!inp.rt.playing;
      if (inp.type === 'replay') return !!(KM.replay && KM.replay.playing);
      const m = KM.inputs.media(inp); return !!(m && m.play && !m.paused);
    },
    restart(inp) {
      inp = KM.getInput(inp); if (!inp) return;
      if (inp.type === 'list') KM.inputTypes.list.go(inp, 0);
      else if (inp.type === 'replay') KM.replay && KM.replay.restart();
      else { const m = KM.inputs.media(inp); if (m && 'currentTime' in m) m.currentTime = inp.opts.markIn || 0; }
    },
    /** posisi media yang bisa diputar: t = posisi, d = durasi, a..b = rentang putar (Mark In/Out). null bila belum siap */
    pos(inp) {
      if (inp.type === 'list' && (!inp.rt.cur || inp.rt.cur.kind === 'image')) return null; // item gambar: tidak ada garis waktu
      const m = KM.inputs.media(inp); if (!m || !(m.duration > 0) || !isFinite(m.duration)) return null;
      const lst = inp.type === 'list', mi = lst ? 0 : Math.max(0, +inp.opts.markIn || 0), mo = lst ? 0 : +inp.opts.markOut || 0;
      const a = Math.min(mi, m.duration), b = mo > a ? Math.min(mo, m.duration) : m.duration;
      return { t: m.currentTime || 0, d: m.duration, a, b };
    },
    /** lompat ke detik t (dibatasi rentang Mark In/Out). Mesin native mengikuti posisi elemen video sendiri. */
    seek(inp, t) {
      inp = KM.getInput(inp); if (!inp) return;
      const m = KM.inputs.media(inp), p = KM.inputs.pos(inp); if (!m || !p) return;
      const v = Math.max(p.a, Math.min(Math.max(p.a, p.b - 0.04), +t || 0));
      if (Math.abs((m.currentTime || 0) - v) > 0.005) m.currentTime = v;
    },
    /** Stop: berhenti & kembali ke awal (Mark In / item pertama daftar putar) */
    stop(inp) {
      inp = KM.getInput(inp); if (!inp) return;
      if (inp.type === 'list') { KM.inputTypes.list.go(inp, 0); KM.inputs.pause(inp); return; }
      KM.inputs.pause(inp); KM.inputs.restart(inp);
    },
    /** Putar ulang: kembali ke awal lalu langsung diputar */
    replay(inp) { inp = KM.getInput(inp); if (!inp) return; KM.inputs.restart(inp); KM.inputs.play(inp); },
    setLoop(inp, on) {
      inp.loop = on; const m = KM.inputs.media(inp);
      if (m && inp.type !== 'list') m.loop = on && !inp.opts.markOut;
      if (inp.type === 'list') inp.opts.loopList = on;
      KM.changed('input');
    },
    /** saat input masuk / keluar program (Auto Play / Auto Pause / Auto Restart) */
    onLive(inp, live) {
      if (!KM.inputs.isPlayable(inp) && inp.type !== 'replay') return;
      if (live) { if (inp.autoRestart) KM.inputs.restart(inp); if (inp.autoPlay) KM.inputs.play(inp); }
      else if (inp.autoPause) KM.inputs.pause(inp);
    }
  };
})(window.KM);
