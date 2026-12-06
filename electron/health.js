/* KLM — data kesehatan sistem untuk panel "Kesehatan" (CPU, memori, disk folder rekaman, catatan kejadian).
   Ringan: hanya dihitung saat halaman meminta (tiap 2 detik selama KLM terbuka). */
'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');

function setup({ ipcMain, app, events, boot }) {
  let prevCpu = null;
  // CPU seluruh PC (semua aplikasi), dari selisih waktu idle/sibuk semua inti
  const cpuAll = () => {
    const cs = os.cpus(); let idle = 0, tot = 0;
    for (const c of cs) { const t = c.times; idle += t.idle; tot += t.user + t.nice + t.sys + t.idle + t.irq; }
    const p = prevCpu; prevCpu = { idle, tot };
    if (!p || tot <= p.tot) return null;
    return Math.max(0, Math.min(100, Math.round((1 - (idle - p.idle) / (tot - p.tot)) * 100)));
  };
  // ruang kosong di drive folder rekaman (folder belum ada → naik ke induk yang ada)
  const diskFree = (dir) => {
    if (!dir || typeof fs.statfsSync !== 'function') return null;
    let d = path.resolve(String(dir));
    for (let i = 0; i < 12; i++) {
      try { const s = fs.statfsSync(d); return { path: d, free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch (e) {}
      const up = path.dirname(d); if (up === d) break; d = up;
    }
    return null;
  };
  const NAMA = { Browser: 'Utama', Tab: 'Tampilan', GPU: 'GPU', Utility: 'Layanan', 'Pepper Plugin': 'Plugin', Zygote: 'Lain' };
  ipcMain.handle('sys:health', (e, opt) => {
    const o = opt || {};
    let appCpu = 0, appMem = 0; const procs = {};
    try {
      for (const m of app.getAppMetrics()) {
        const c = (m.cpu && m.cpu.percentCPUUsage) || 0, mem = ((m.memory && m.memory.workingSetSize) || 0) / 1024; // MB
        appCpu += c; appMem += mem;
        const k = NAMA[m.type] || m.type; const p = procs[k] || (procs[k] = { cpu: 0, mem: 0, n: 0 });
        p.cpu += c; p.mem += mem; p.n++;
      }
    } catch (er) {}
    const ncpu = os.cpus().length || 1;
    return {
      t: Date.now(), up: Math.round(process.uptime()),
      cpu: cpuAll(), // % seluruh PC
      appCpu: Math.round(appCpu / ncpu), // % KLM (semua prosesnya) dari kapasitas seluruh inti
      appMem: Math.round(appMem), // MB
      procs: Object.entries(procs).map(([k, v]) => ({ name: k, cpu: Math.round(v.cpu / ncpu), mem: Math.round(v.mem), n: v.n })).sort((a, b) => b.mem - a.mem),
      memFree: Math.round(os.freemem() / 1048576), memTotal: Math.round(os.totalmem() / 1048576),
      disk: diskFree(o.recFolder),
      events: events.slice(-40),
      streamLog: (() => { // catatan streaming terakhir (config/klm-stream.log) → laporan Kesehatan
        try { const f = path.join(process.env.KLM_CONFIG_DIR || '', 'klm-stream.log'); const st = fs.statSync(f), n = Math.min(st.size, 16384), b = Buffer.alloc(n), fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd); return b.toString('utf8').split('\n').filter(Boolean).slice(-12); } catch (er) { return []; }
      })(),
      boot: o.boot && boot ? boot() : undefined
    };
  });
}
module.exports = { setup };
