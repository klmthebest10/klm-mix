/* UTC Score (mandiri) — server lokal scoreboard olahraga
 * Panel: http://127.0.0.1:7171/   Overlay (vMix/OBS): /overlay   Layar arena: /arena   Turnamen: /turnamen   HP: /hp
 * Jalankan tanpa jendela: node server.js
 */
'use strict';
const path = require('path');
const os = require('os');
const createScore = require('./lib/score');

function localIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push({ name, address: a.address });
  return out;
}

async function start(o) {
  o = o || {};
  const score = createScore({ dataDir: o.dataDir || path.join(os.homedir(), '.utc-score'), pubDir: path.join(__dirname, 'pub'), localIPs });
  const port = await score.start(o.port || 7171);
  if (!port) throw new Error('Tidak ada port kosong');
  return { port, score, shutdown: () => score.shutdown() };
}
module.exports = { start };

if (require.main === module) {
  start().then((r) => {
    console.log('UTC Score siap');
    console.log('  Panel   : http://127.0.0.1:' + r.port + '/');
    console.log('  Overlay : http://127.0.0.1:' + r.port + '/overlay');
    for (const ip of localIPs()) console.log('  HP/LAN  : http://' + ip.address + ':' + r.port + '/hp');
  }).catch((e) => { console.error(e); process.exit(1); });
}
