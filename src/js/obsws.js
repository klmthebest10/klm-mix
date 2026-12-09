/* KLM — permintaan obs-websocket v5 dijalankan di mixer (KLM Native M6). Bingkai protokol ada di electron/obsws.js.
 * Peta: input KLM = "scene" OBS (nama = judul input, uuid = id input); mode Studio selalu aktif (Preview = scene pratinjau);
 * rekam / streaming / replay buffer / kamera virtual (= output NDI) / mute & volume input / transisi bawaan. */
'use strict';
(function (KM) {
  const S = KM.state;
  const OBS = KM.obs = {};
  const E = () => KM.engine, R = () => KM.rec;
  const ok = (data) => ({ ok: true, data });
  const bad = (msg, code) => ({ ok: false, msg, code: code || 205 });
  const NOT_FOUND = 600;
  const scene = (i) => (i ? { sceneName: i.title, sceneUuid: i.id } : { sceneName: null, sceneUuid: null });
  const scenes = () => S.inputs.filter((i) => !(KM.inputTypes[i.type] || {}).noVideo);
  /** cari input menurut uuid / nama / nomor (OBS memakai nama) */
  function find(d, nameKey, uuidKey) {
    const id = d[uuidKey || 'sceneUuid'], nm = d[nameKey || 'sceneName'];
    if (id) { const i = KM.getInput(id); if (i) return i; }
    if (nm != null) { const i = S.inputs.find((x) => x.title === nm) || S.inputs.find((x) => x.title.toLowerCase() === String(nm).toLowerCase()) || KM.getInput(nm); if (i) return i; }
    return null;
  }
  const tc = (sec) => { const ms = Math.max(0, Math.round(sec * 1000)), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return [h, m, s].map((x) => String(x).padStart(2, '0')).join(':') + '.' + String(ms % 1000).padStart(3, '0'); };
  const volDb = (v) => (v <= 0 ? -100 : 20 * Math.log10(KM.audio.volToGain(v)));
  const fromMul = (mul) => KM.clamp(Math.sqrt(Math.max(0, mul)) * 100, 0, 100);
  const audioInputs = () => S.inputs.filter((i) => KM.inputs.hasAudio(i));
  const kind = (i) => ({ camera: 'dshow_input', audio: 'wasapi_input_capture', video: 'ffmpeg_source', image: 'image_source', colour: 'color_source_v3', browser: 'browser_source', screen: 'monitor_capture', title: 'text_gdiplus_v3' }[i.type] || 'klm_' + i.type);
  const trans = () => KM.settings.transitions[0] || { type: 'fade', dur: 500 };
  const TRANS_NAMES = { cut: 'Cut', fade: 'Fade', merge: 'Fade', wipe: 'Swipe', slide: 'Slide', stinger1: 'Stinger', zoom: 'Zoom' };

  const H = {
    GetVersion: () => ok({ obsVersion: '30.2.0', obsWebSocketVersion: '5.5.0', rpcVersion: 1, availableRequests: Object.keys(H), supportedImageFormats: ['png', 'jpg'], platform: 'windows', platformDescription: 'KLM — Kinetic Live Mixer ' + KM.version }),
    GetStats: (d, st) => { const N = KM.nengine; return ok({ cpuUsage: (KM.perf && KM.perf.cpu) || 0, memoryUsage: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0, availableDiskSpace: 0, activeFps: (N && N.pgm && N.fps) || E().fps || 0, averageFrameRenderTime: (N && N.pgm ? N.ms : E().renderMs) || 0, renderSkippedFrames: 0, renderTotalFrames: E().frame || 0, outputSkippedFrames: 0, outputTotalFrames: E().frame || 0, webSocketSessionIncomingMessages: (st && st.inMsg) || 0, webSocketSessionOutgoingMessages: (st && st.outMsg) || 0 }); },
    // ---- scene (= input KLM) ----
    GetSceneList: () => { const p = KM.getInput(S.programId), v = KM.getInput(S.previewId), l = scenes(); return ok({ currentProgramSceneName: p ? p.title : null, currentProgramSceneUuid: p ? p.id : null, currentPreviewSceneName: v ? v.title : null, currentPreviewSceneUuid: v ? v.id : null, scenes: l.map((i, n) => ({ sceneIndex: l.length - 1 - n, sceneName: i.title, sceneUuid: i.id })).reverse() }); },
    GetGroupList: () => ok({ groups: [] }),
    GetCurrentProgramScene: () => { const p = KM.getInput(S.programId); return ok(Object.assign(scene(p), { currentProgramSceneName: p ? p.title : null, currentProgramSceneUuid: p ? p.id : null })); },
    SetCurrentProgramScene: (d) => { const i = find(d); if (!i) return bad('scene tidak ditemukan', NOT_FOUND); E().cut(i.id); return ok(); },
    GetCurrentPreviewScene: () => { const v = KM.getInput(S.previewId); return ok(Object.assign(scene(v), { currentPreviewSceneName: v ? v.title : null, currentPreviewSceneUuid: v ? v.id : null })); },
    SetCurrentPreviewScene: (d) => { const i = find(d); if (!i) return bad('scene tidak ditemukan', NOT_FOUND); E().setPreview(i.id); return ok(); },
    GetStudioModeEnabled: () => ok({ studioModeEnabled: true }),
    SetStudioModeEnabled: () => ok(),
    TriggerStudioModeTransition: () => { const t = trans(); E().transition(t.type, t.dur); return ok(); },
    GetSceneSceneTransitionOverride: () => ok({ transitionName: null, transitionDuration: null }),
    // ---- transisi ----
    GetTransitionKindList: () => ok({ transitionKinds: ['cut_transition', 'fade_transition', 'swipe_transition', 'slide_transition', 'stinger_transition'] }),
    GetSceneTransitionList: () => ok({ currentSceneTransitionName: TRANS_NAMES[trans().type] || trans().type, currentSceneTransitionUuid: trans().type, currentSceneTransitionKind: trans().type + '_transition', transitions: KM.settings.transitions.map((t) => ({ transitionName: TRANS_NAMES[t.type] || t.type, transitionUuid: t.type, transitionKind: t.type + '_transition', transitionFixed: t.type === 'cut', transitionConfigurable: false })) }),
    GetCurrentSceneTransition: () => { const t = trans(); return ok({ transitionName: TRANS_NAMES[t.type] || t.type, transitionUuid: t.type, transitionKind: t.type + '_transition', transitionFixed: t.type === 'cut', transitionDuration: t.dur, transitionConfigurable: false, transitionSettings: {} }); },
    SetCurrentSceneTransition: (d) => { const n = String(d.transitionName || '').toLowerCase(), i = KM.settings.transitions.findIndex((t) => t.type === n || (TRANS_NAMES[t.type] || '').toLowerCase() === n); if (i < 0) return bad('transisi tidak ditemukan', NOT_FOUND); const [t] = KM.settings.transitions.splice(i, 1); KM.settings.transitions.unshift(t); KM.saveSettings(); KM.changed('trans'); return ok(); },
    SetCurrentSceneTransitionDuration: (d) => { trans().dur = KM.clamp(+d.transitionDuration || 0, 50, 20000); KM.saveSettings(); KM.changed('trans'); return ok(); },
    SetTBarPosition: (d) => { E().setTbar(KM.clamp(+d.position || 0, 0, 1)); if (d.release !== false && +d.position >= 1) E().tbarRelease(); return ok(); },
    // ---- rekam ----
    GetRecordStatus: () => ok({ outputActive: !!S.recording, outputPaused: false, outputTimecode: tc(R().recTime()), outputDuration: Math.round(R().recTime() * 1000), outputBytes: 0 }),
    StartRecord: () => { if (S.recording) return bad('sudah merekam', 500); R().startRecording(); return ok(); },
    StopRecord: async () => { if (!S.recording) return bad('tidak sedang merekam', 501); const x = KM.nengine && R().recNative && KM.nengine.outs.get(R().recNative); const p = x && x.path; R().stopRecording(); return ok({ outputPath: p || R().lastRecording || '' }); },
    ToggleRecord: () => { const on = !S.recording; on ? R().startRecording() : R().stopRecording(); return ok({ outputActive: on }); },
    PauseRecord: () => bad('jeda rekam belum didukung KLM', 702), ResumeRecord: () => bad('jeda rekam belum didukung KLM', 702),
    ToggleRecordPause: () => bad('jeda rekam belum didukung KLM', 702),
    GetRecordDirectory: async () => ok({ recordDirectory: await KM.defaultFolder('rec') }),
    // ---- streaming ----
    GetStreamStatus: () => { const t = S.streaming && R().streamT0 ? (Date.now() - R().streamT0) / 1000 : 0; return ok({ outputActive: !!S.streaming, outputReconnecting: false, outputTimecode: tc(t), outputDuration: Math.round(t * 1000), outputCongestion: 0, outputBytes: 0, outputSkippedFrames: 0, outputTotalFrames: 0 }); },
    StartStream: () => { if (S.streaming) return bad('sudah live', 500); R().startStreaming(); return ok(); },
    StopStream: () => { if (!S.streaming) return bad('tidak sedang live', 501); R().stopStreaming(); return ok(); },
    ToggleStream: () => { const on = !S.streaming; on ? R().startStreaming() : R().stopStreaming(); return ok({ outputActive: on }); },
    // ---- replay buffer (KLM: penyangga N detik Program di mesin native) ----
    GetReplayBufferStatus: () => ok({ outputActive: !!(KM.rbuf && KM.rbuf.on()) }),
    StartReplayBuffer: async () => { if (!KM.rbuf) return bad('replay buffer tidak tersedia', 703); const r = await KM.rbuf.start(); return r === true ? ok() : bad(String(r || 'gagal')); },
    StopReplayBuffer: () => { if (KM.rbuf) KM.rbuf.stop(); return ok(); },
    ToggleReplayBuffer: async () => { if (!KM.rbuf) return bad('replay buffer tidak tersedia', 703); const on = !KM.rbuf.on(); if (on) await KM.rbuf.start(); else KM.rbuf.stop(); return ok({ outputActive: on }); },
    SaveReplayBuffer: async () => { if (!KM.rbuf || !KM.rbuf.on()) return bad('replay buffer belum aktif', 501); const p = await KM.rbuf.save(); return p ? ok() : bad('gagal menyimpan replay'); },
    GetLastReplayBufferReplay: () => ok({ savedReplayPath: (KM.rbuf && KM.rbuf.last) || '' }),
    // ---- kamera virtual = output NDI (dipakai NDI Webcam / OBS NDI) ----
    GetVirtualCamStatus: () => ok({ outputActive: !!S.ndiOut }),
    StartVirtualCam: async () => { await R().startNdi(); return ok(); },
    StopVirtualCam: () => { R().stopNdi(); return ok(); },
    ToggleVirtualCam: async () => { const on = !S.ndiOut; if (on) await R().startNdi(); else R().stopNdi(); return ok({ outputActive: on }); },
    // ---- input audio ----
    GetInputList: () => ok({ inputs: S.inputs.map((i) => ({ inputName: i.title, inputUuid: i.id, inputKind: kind(i), unversionedInputKind: kind(i) })) }),
    GetInputKindList: () => ok({ inputKinds: [...new Set(S.inputs.map(kind))] }),
    GetSpecialInputs: () => ok({ desktop1: null, desktop2: null, mic1: null, mic2: null, mic3: null, mic4: null }),
    GetInputMute: (d) => { const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND); return ok({ inputMuted: !!i.audio.mute }); },
    SetInputMute: (d) => { const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND); KM.audio.set(i, 'mute', !!d.inputMuted); return ok(); },
    ToggleInputMute: (d) => { const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND); KM.audio.set(i, 'mute', null); return ok({ inputMuted: !!i.audio.mute }); },
    GetInputVolume: (d) => { const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND); return ok({ inputVolumeMul: KM.audio.volToGain(i.audio.vol), inputVolumeDb: volDb(i.audio.vol) }); },
    SetInputVolume: (d) => {
      const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND);
      const v = d.inputVolumeMul != null ? fromMul(+d.inputVolumeMul) : d.inputVolumeDb != null ? fromMul(Math.pow(10, (+d.inputVolumeDb) / 20)) : null;
      if (v == null) return bad('inputVolumeMul / inputVolumeDb kosong', 300); KM.audio.set(i, 'vol', v); return ok();
    },
    GetInputAudioMonitorType: (d) => { const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND); return ok({ monitorType: i.audio.solo ? 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT' : 'OBS_MONITORING_TYPE_NONE' }); },
    SetInputAudioMonitorType: (d) => { const i = find(d, 'inputName', 'inputUuid'); if (!i) return bad('input tidak ditemukan', NOT_FOUND); KM.audio.set(i, 'solo', d.monitorType !== 'OBS_MONITORING_TYPE_NONE'); return ok(); },
    // ---- lain-lain ----
    GetSourceScreenshot: (d) => { const i = find(d, 'sourceName', 'sourceUuid'); if (!i) return bad('sumber tidak ditemukan', NOT_FOUND); const w = Math.min(+d.imageWidth || 640, 1920), h = Math.round(w * KM.settings.height / KM.settings.width), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, w, h); try { E().drawInputRect(g, i, 0, 0, w, h, 0); } catch (e) {} return ok({ imageData: c.toDataURL(/jpe?g/i.test(d.imageFormat || '') ? 'image/jpeg' : 'image/png') }); },
    TriggerHotkeyByName: (d) => (KM.api.functions[d.hotkeyName] ? (KM.api.exec(d.hotkeyName, {}), ok()) : bad('hotkey tidak dikenal', NOT_FOUND)),
    CallVendorRequest: async (d) => { if (d.vendorName !== 'klm') return bad('vendor tidak dikenal', NOT_FOUND); const r = await KM.api.exec(d.requestType, d.requestData || {}); return ok({ vendorName: 'klm', requestType: d.requestType, responseData: { result: r } }); } // fungsi API KLM/vMix apa pun
  };
  OBS.requests = () => Object.keys(H);
  OBS.handle = async function (req, data, stats) {
    const f = H[req]; if (!f) return { ok: false, code: 204, msg: 'requestType tidak dikenal: ' + req };
    try { return (await f(data || {}, stats)) || ok(); } catch (e) { return bad(e.message || String(e)); }
  };

  // ---- event ke klien obs-websocket: dibandingkan tiap 150 ms, hanya yang berubah yang dikirim ----
  const INT = { General: 1, Config: 2, Scenes: 4, Inputs: 8, Transitions: 16, Outputs: 64 };
  let prev = null;
  function ev(type, data, intent) { if (KM.link && KM.link.send) KM.link.send({ t: 'obs-ev', type, data, intent }); }
  const outState = (on) => (on ? 'OBS_WEBSOCKET_OUTPUT_STARTED' : 'OBS_WEBSOCKET_OUTPUT_STOPPED');
  setInterval(() => {
    const cur = { pgm: S.programId, pvw: S.previewId, rec: !!S.recording, str: !!S.streaming, ndi: !!S.ndiOut, rb: !!(KM.rbuf && KM.rbuf.on()), scenes: scenes().map((i) => i.id + ':' + i.title).join('|'), mutes: audioInputs().map((i) => i.id + ':' + (i.audio.mute ? 'M' : '') + ':' + Math.round(i.audio.vol)).join('|'), tr: trans().type + trans().dur };
    if (!prev) { prev = cur; return; }
    if (cur.scenes !== prev.scenes) ev('SceneListChanged', { scenes: scenes().map((i, n, l) => ({ sceneIndex: l.length - 1 - n, sceneName: i.title, sceneUuid: i.id })).reverse() }, INT.Scenes);
    if (cur.pgm !== prev.pgm) ev('CurrentProgramSceneChanged', scene(KM.getInput(cur.pgm)), INT.Scenes);
    if (cur.pvw !== prev.pvw) ev('CurrentPreviewSceneChanged', scene(KM.getInput(cur.pvw)), INT.Scenes);
    if (cur.rec !== prev.rec) ev('RecordStateChanged', { outputActive: cur.rec, outputState: outState(cur.rec), outputPath: cur.rec ? null : R().lastRecording || null }, INT.Outputs);
    if (cur.str !== prev.str) ev('StreamStateChanged', { outputActive: cur.str, outputState: outState(cur.str) }, INT.Outputs);
    if (cur.ndi !== prev.ndi) ev('VirtualcamStateChanged', { outputActive: cur.ndi, outputState: outState(cur.ndi) }, INT.Outputs);
    if (cur.rb !== prev.rb) ev('ReplayBufferStateChanged', { outputActive: cur.rb, outputState: outState(cur.rb) }, INT.Outputs);
    if (cur.tr !== prev.tr) ev('CurrentSceneTransitionChanged', { transitionName: TRANS_NAMES[trans().type] || trans().type, transitionUuid: trans().type }, INT.Transitions);
    if (cur.mutes !== prev.mutes) {
      const old = new Map(prev.mutes.split('|').filter(Boolean).map((x) => { const [id, m, v] = x.split(':'); return [id, { m: m === 'M', v: +v }]; }));
      for (const i of audioInputs()) {
        const o = old.get(i.id), m = !!i.audio.mute, v = Math.round(i.audio.vol);
        if (!o || o.m !== m) ev('InputMuteStateChanged', { inputName: i.title, inputUuid: i.id, inputMuted: m }, INT.Inputs);
        if (!o || o.v !== v) ev('InputVolumeChanged', { inputName: i.title, inputUuid: i.id, inputVolumeMul: KM.audio.volToGain(i.audio.vol), inputVolumeDb: volDb(i.audio.vol) }, INT.Inputs);
      }
    }
    prev = cur;
  }, 150);
  OBS.event = ev;
})(window.KM);
