/* KLM — server kompatibel obs-websocket v5 (KLM Native M6)
 * Aplikasi & alat yang biasa mengendalikan OBS (Stream Deck plugin OBS, Bitfocus Companion modul OBS, Touch Portal, Loupedeck,
 * OBS Blade, skrip obs-websocket-js / obsws-python) bisa langsung mengendalikan KLM: input KLM tampil sebagai "scene",
 * mode Studio selalu aktif (Preview / Program), rekam, streaming, replay buffer, kamera virtual (NDI), mute & volume.
 * Protokol: https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md (rpcVersion 1)
 * Lapisan ini hanya membingkai protokol; permintaan dijalankan mixer KLM (src/js/obsws.js lewat callMixer). */
'use strict';
const crypto = require('crypto');
const http = require('http');
const { WebSocketServer } = require('ws');

const OP = { Hello: 0, Identify: 1, Identified: 2, Reidentify: 3, Event: 5, Request: 6, RequestResponse: 7, RequestBatch: 8, RequestBatchResponse: 9 };
const ST = { Success: 100, MissingRequestType: 203, UnknownRequestType: 204, GenericError: 205, ResourceNotFound: 600, NotReady: 207 };
const SUB_ALL = 0x7FF; // General..Ui (tanpa event bervolume tinggi)
const sha = (s) => crypto.createHash('sha256').update(s).digest('base64');

function start(opts) {
  const o = Object.assign({ port: 4455, password: '', host: '0.0.0.0', call: null, log: () => {} }, opts);
  const sessions = new Set();
  const server = http.createServer((q, s) => { s.writeHead(426, { 'Content-Type': 'text/plain' }); s.end('KLM obs-websocket v5 — sambungkan dengan klien WebSocket'); });
  const wss = new WebSocketServer({ server, handleProtocols: (ps) => (ps.has('obswebsocket.json') ? 'obswebsocket.json' : false) });
  const st = { port: 0, err: '', clients: 0 };

  wss.on('connection', (ws) => {
    const S = { ws, identified: false, subs: SUB_ALL, salt: crypto.randomBytes(16).toString('base64'), challenge: crypto.randomBytes(16).toString('base64'), inMsg: 0, outMsg: 0 };
    sessions.add(S); st.clients = sessions.size;
    const send = (op, d) => { try { if (ws.readyState === 1) { ws.send(JSON.stringify({ op, d })); S.outMsg++; } } catch (e) {} };
    S.send = send;
    send(OP.Hello, Object.assign({ obsWebSocketVersion: '5.5.0', rpcVersion: 1 }, o.password ? { authentication: { challenge: S.challenge, salt: S.salt } } : {}));
    ws.on('message', async (raw) => {
      S.inMsg++;
      let m; try { m = JSON.parse(raw); } catch (e) { return ws.close(4002, 'Pesan bukan JSON'); }
      const d = m.d || {};
      if (m.op === OP.Identify) {
        if (S.identified) return ws.close(4011, 'Sudah teridentifikasi');
        if (o.password && d.authentication !== sha(sha(o.password + S.salt) + S.challenge)) return ws.close(4009, 'Autentikasi gagal');
        if (d.rpcVersion != null && +d.rpcVersion !== 1) return ws.close(4010, 'rpcVersion tidak didukung');
        S.identified = true; if (d.eventSubscriptions != null) S.subs = d.eventSubscriptions >>> 0;
        return send(OP.Identified, { negotiatedRpcVersion: 1 });
      }
      if (!S.identified) return ws.close(4007, 'Belum Identify');
      if (m.op === OP.Reidentify) { if (d.eventSubscriptions != null) S.subs = d.eventSubscriptions >>> 0; return send(OP.Identified, { negotiatedRpcVersion: 1 }); }
      if (m.op === OP.Request) return send(OP.RequestResponse, await run(d, S));
      if (m.op === OP.RequestBatch) {
        const out = [];
        for (const r of d.requests || []) {
          if (r.requestType === 'Sleep') { await new Promise((x) => setTimeout(x, Math.min(50000, +(r.requestData || {}).sleepMillis || 0))); out.push({ requestType: 'Sleep', requestId: r.requestId, requestStatus: { result: true, code: ST.Success } }); continue; }
          const res = await run(r, S); out.push(res);
          if (d.haltOnFailure && !res.requestStatus.result) break;
        }
        return send(OP.RequestBatchResponse, { requestId: d.requestId, results: out });
      }
    });
    ws.on('close', () => { sessions.delete(S); st.clients = sessions.size; });
    ws.on('error', () => {});
  });

  async function run(d, S) {
    const base = { requestType: d.requestType, requestId: d.requestId };
    if (!d.requestType) return Object.assign(base, { requestStatus: { result: false, code: ST.MissingRequestType, comment: 'requestType kosong' } });
    if (d.requestType === 'GetVersion' && !o.call) return Object.assign(base, { requestStatus: { result: true, code: ST.Success }, responseData: { obsVersion: '30.2.0', obsWebSocketVersion: '5.5.0', rpcVersion: 1 } });
    let r;
    try { r = await o.call(d.requestType, d.requestData || {}, { inMsg: S.inMsg, outMsg: S.outMsg }); }
    catch (e) { r = { ok: false, code: ST.GenericError, msg: e.message }; }
    if (!r || r.ok === false) return Object.assign(base, { requestStatus: { result: false, code: (r && r.code) || ST.GenericError, comment: (r && r.msg) || 'gagal' } });
    return Object.assign(base, { requestStatus: { result: true, code: ST.Success } }, r.data !== undefined ? { responseData: r.data } : {});
  }

  /** event dari mixer → klien yang berlangganan kelompok event itu */
  function event(type, data, intent) {
    for (const S of sessions) if (S.identified && (S.subs & (intent || 1))) S.send(OP.Event, { eventType: type, eventIntent: intent || 1, eventData: data || {} });
  }
  function stop() { for (const S of sessions) { try { S.ws.close(1001, 'KLM ditutup'); } catch (e) {} } try { wss.close(); server.close(); } catch (e) {} }

  server.on('error', (e) => { st.err = e.code === 'EADDRINUSE' ? 'port ' + o.port + ' dipakai aplikasi lain (OBS terbuka?)' : e.message; o.log('[obsws] ' + st.err); });
  server.listen(o.port, o.host, () => { st.port = server.address().port; o.log('[obsws] obs-websocket v5 di port ' + st.port + (o.password ? ' (dengan kata sandi)' : '')); });
  return { event, stop, status: () => Object.assign({}, st), clients: () => sessions.size };
}

module.exports = { start, OP, ST, sha };
