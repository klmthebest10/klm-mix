/* KLM - boot
 * Setiap modul dinyalakan terpisah: bila satu bagian gagal (mis. perangkat audio bermasalah),
 * bagian lain tetap jalan, error dicatat & ditampilkan, dan layar pembuka selalu ditutup.
 */
'use strict';
(function (KM) {
  function fitCanvases() {
    const ar = KM.settings.width + ' / ' + KM.settings.height;
    KM.$('#pgm').style.aspectRatio = ar; KM.$('#pvw').style.aspectRatio = ar;
  }
  KM.bootErrors = [];
  const hideSplash = (instant) => { const sp = document.getElementById('splash'); if (sp && !sp.classList.contains('done')) { if (instant) sp.classList.add('instant'); sp.classList.add('done'); setTimeout(() => sp.remove(), 600); } };
  setTimeout(hideSplash, 12000); // pengaman terakhir
  window.addEventListener('error', (e) => { if (KM.toast && e && e.message && !/ResizeObserver/.test(e.message)) console.warn('[KLM] ' + e.message); });
  // layar pembuka tergambar dulu (1 frame), baru modul dinyalakan → jendela langsung tampil, tidak terasa macet
  let booted = false;
  const afterPaint = (fn) => { const go = () => { if (!booted) { booted = true; fn(); } }; requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 250); };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => afterPaint(boot));
  else afterPaint(boot); // bundle dimuat setelah layar pembuka tergambar (DOM sudah siap)
  // tahap penyiapan yang sebenarnya, ditampilkan di layar pembuka (jendela pembuka di PC, #splash di web/HP)
  const frame = () => new Promise((r) => { let d = false; const go = () => { if (!d) { d = true; r(); } }; requestAnimationFrame(go); setTimeout(go, 60); });
  async function stage(pct, text, name, fn) {
    const st = document.getElementById('splashSt'), pb = document.getElementById('splashPb');
    if (st) st.textContent = text; if (pb) pb.style.width = pct + '%';
    if (KM.isElectron) { try { window.klm.invoke('app:boot', pct, text); } catch (e) {} }
    await frame();
    const t0 = performance.now();
    if (fn) { try { await fn(); } catch (e) { console.error('[boot] ' + name, e); KM.bootErrors.push(name + ': ' + (e && e.message || e)); } }
    KM.bootT.st[name] = Math.round(performance.now() - t0);
  }
  // lama pembukaan (untuk laporan Kesehatan): halaman mulai dimuat → skrip berjalan → siap
  KM.bootT = { script: 0, ready: 0, st: {} };
  async function boot() {
    KM.bootT.script = Math.round(performance.now());
    await stage(12, 'Menyiapkan mesin audio…', 'audio', () => KM.audio.init());
    await stage(30, 'Menyalakan mesin video…', 'engine', () => KM.engine.init(KM.$('#pgm'), KM.$('#pvw')));
    await stage(46, 'Menghubungkan grafis UTC…', 'utc', () => KM.utc.boot());
    if (KM.isElectron && KM.settings.srt && KM.settings.srt.autoStart) setTimeout(() => KM.rec.startSrt(), 2500);
    await stage(62, 'Menyusun ruang kendali…', 'ui', () => { KM.ui.init(); KM.ui.dockTab('audio'); fitCanvases(); KM.on('resized', fitCanvases); });
    await stage(78, 'Menghubungkan jaringan & perangkat…', 'link', async () => { try { await Promise.race([KM.link.rtcWarm(), new Promise((r) => setTimeout(r, 4000))]); } catch (e) {} try { KM.link.hostEnsure(); } catch (e) {} KM.link.connect(); if (KM.settings.net && KM.settings.net.on) setTimeout(() => KM.link.netStart(), 2000); if (KM.isElectron) { try { KM._appInfo = await Promise.race([window.klm.invoke('app:info'), new Promise((r) => setTimeout(r, 1500))]); } catch (e) {} } });
    await stage(92, 'Merapikan tampilan…', 'font', async () => { try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 700))]); } catch (e) {} await frame(); await frame(); });
    await stage(100, 'Siap', 'siap');
    hideSplash(KM.isElectron);
    KM.bootT.ready = Math.round(performance.now());
    if (KM.isElectron) { try { window.klm.invoke('app:ready'); } catch (e) {} }
    if (KM.perf.autoPicked) { KM.saveSettings(); setTimeout(() => KM.toast('Perangkat ini terdeteksi ringan — KLM memakai mode Hemat (720p 30fps). Bisa diubah di pojok kanan atas.', 'info', 8000), 1200); }
    const recovering = location.hash === '#pulih';
    if (recovering) { KM.recoveredAt = Date.now(); let done; KM.restoring = new Promise((r) => { done = r; }); history.replaceState(null, '', location.pathname); setTimeout(async () => { try { await KM.ui.restoreAutosave('silent'); } finally { done(); KM.restoring = null; } KM.toast('KLM dipulihkan otomatis setelah gangguan — sesi terakhir dimuat kembali', 'warn', 8000); try { if (KM.rec && KM.rec.resumeAfterRecover) await KM.rec.resumeAfterRecover(); } catch (e) { console.warn('[KLM] lanjutkan live', e); } }, 400); }
    if (KM.bootErrors.length) setTimeout(() => KM.toast && KM.toast('Sebagian modul gagal dimuat: ' + KM.bootErrors.join(' • ') + ' — fitur lain tetap berjalan.', 'warn', 9000), 800);
    // popup 'pulihkan sesi terakhir' saat boot dihapus; pemulihan manual tetap lewat menu Preset → Pulihkan sesi terakhir
    window.addEventListener('beforeunload', () => { try { KM.ui.autosave(true); } catch (e) {} });
    KM.readyAt = performance.timeOrigin + performance.now();
    console.log('%cKLM ' + KM.version + ' siap', 'color:#22c55e;font-weight:bold');
  }
})(window.KM);
