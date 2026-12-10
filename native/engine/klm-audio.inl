// KLM Native M2 — mixer audio native di mesin (bagian Windows). Inti DSP: klm-amix-core.h.
//
// Semua sumber audio yang ditangkap/didekode mesin (audio file video, aliran, capture card, mic lewat `ain`) masuk ke
// mixer ini; sumber yang hanya ada di KLM (mis. KLMCAM/Call/Web Browser) dikirim KLM lewat `apcm`. Bila `amix 1`,
// audio output (rekam/streaming native) diambil dari bus Master mixer ini — bukan lagi dari tampilan KLM — sehingga
// tampilan macet/crash tidak memutus audio siaran. Bus juga bisa diputar ke perangkat (monitor headphone, bus A–G).
//
// Perintah:
//   amix <0|1>                       mixer native jadi sumber audio output native
//   aset <id> <k=v,...>              parameter sumber (lihat amix::Mixer::setSrc)
//   abus <0..7> <k=v,...>            parameter bus (0 = Master, 1..7 = A..G): g m lim; Master juga lc (plafon dBTP) lr (release ms)
//   amm2 <id> <0|1>                  mix-minus untuk tamu <id> (Master tanpa suaranya sendiri) → PCM "_mm<id>" lewat fd 4
//   amm <0|1>                        kirim jumlah sumber mesin ke KLM (sumber "_nat" lewat fd 4) untuk mix-minus tamu KLM Call
//   aloudreset                       ulang meter loudness Integrated / True Peak maks.
//   afx <id|#0> <specHex>            rak efek input (id sumber) atau Master (#0); spec (hex UTF-8, "-" = kosong): slot
//                                    "id|tipe|on|mix|k=v,…" dipisah ';'
//   airload <namaHex> <pathHex>      muat file impulse response (wav/flac/mp3) untuk reverb "ir:<namaHex>"
//   aout <0..8> <namaHex|->          putar bus ke perangkat keluaran (8 = monitor: Master / sumber solo; nama perangkat / "default"; - = berhenti)
//   ain <id> <labelHex|->            tangkap perangkat audio (mic / line in) sebagai sumber mixer
//   apcm <id> <rate> <ch> <n>        + n byte PCM s16le (sumber dari KLM)
//   adel <id>                        hapus sumber
// Keluaran: alvl <id>=<pkL>,<pkR> ... |0=..|1=..   (puncak dB×10, 20×/dtk)  •  aerr <id> <pesan>  •  aok <id> <info>
//           aloud <M> <S> <I> <TP> <TPmaks> <durasi dtk×10> <GR limiter>   (dB×10, −999 = sunyi; 10×/dtk, Master)
//           afxgr <id>:<slot>=<dB×10>,…;…   pengurangan gain kompresor/limiter di rak efek (10×/dtk)  •  airok / airerr <namaHex>
// Tahap 1 (mixer native penuh): selama amix 1, PCM sumber mesin TIDAK lagi dikirim ke tampilan KLM — meter, monitor, loudness,
// reverb & solo dikerjakan di sini. Hanya sumber ber-efek/VST (r=1) atau yang diminta (k=1) yang tetap diteruskan.
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <ksmedia.h>
#include <initguid.h>
#include <functiondiscoverykeys_devpkey.h>
#include "klm-amix-core.h"

static amix::Mixer& g_amix = *new amix::Mixer; // sengaja tidak pernah dihapus: utas mixer bisa masih berjalan saat proses keluar (destruktor statis → crash)
static std::atomic<bool> g_amixOn{ false }, g_amixRun{ false };
static std::atomic<unsigned long long> g_amixBlocks{ 0 };
static std::atomic<int> g_amixBus{ 0 }; // bus yang dikirim ke output native (0 = Master, 1..7 = A..G)
static std::atomic<bool> g_amm{ false }, g_loudReset{ false };
static void pcmSend(const std::string& id, UINT rate, UINT ch, const int16_t* pcm, size_t frames);
// PCM sumber mesin perlu dikirim ke tampilan KLM? (mixer native mati = selalu, kecuali mic yang KLM buka sendiri)
static bool amixToKlm(const std::string& id) {
  auto s = g_amix.get(id, false); if (!s) return !g_amixOn;
  std::lock_guard<std::mutex> l(s->mx); if (s->local) return false;
  return !g_amixOn || s->remote || s->toKlm;
}
static void amixFeed(const std::string& id, UINT rate, UINT ch, const int16_t* pcm, size_t frames) {
  if (!g_amixRun) return;
  { auto s0 = g_amix.get(id, false); if (s0) { std::lock_guard<std::mutex> l(s0->mx); if (s0->remote) return; } }
  auto s = g_amix.get(id, true); std::lock_guard<std::mutex> l(s->mx); s->feed(rate, ch, pcm, frames); s->fedAt = nowMs();
}

// ---- keluaran bus ke perangkat (WASAPI bersama, float 48 kHz stereo, konversi otomatis Windows)
struct AOut { int bus = 0; std::wstring want; std::atomic<bool> stop{ false }; std::mutex mx; std::deque<float> q; };
static std::mutex g_aoutMx; static std::shared_ptr<AOut> g_aout[amix::NBUS + 1]; // [NBUS] = monitor
static void aoutThread(std::shared_ptr<AOut> o) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  ComPtr<IMMDeviceEnumerator> en; ComPtr<IMMDevice> dev;
  if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&en)))) { emit("aerr out%d enumerator", o->bus); CoUninitialize(); return; }
  const std::wstring want = lower(o->want);
  if (!want.empty() && want != L"default") {
    ComPtr<IMMDeviceCollection> col; UINT n = 0;
    if (SUCCEEDED(en->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &col)) && SUCCEEDED(col->GetCount(&n))) {
      for (UINT i = 0; i < n && !dev; i++) {
        ComPtr<IMMDevice> d; ComPtr<IPropertyStore> ps; PROPVARIANT v; PropVariantInit(&v);
        if (FAILED(col->Item(i, &d)) || FAILED(d->OpenPropertyStore(STGM_READ, &ps)) || FAILED(ps->GetValue(PKEY_Device_FriendlyName, &v))) continue;
        std::wstring nm = v.vt == VT_LPWSTR && v.pwszVal ? lower(v.pwszVal) : L""; PropVariantClear(&v);
        if (!nm.empty() && (nm == want || nm.find(want) != std::wstring::npos || want.find(nm) != std::wstring::npos)) dev = d;
      }
    }
  }
  if (!dev && FAILED(en->GetDefaultAudioEndpoint(eRender, eConsole, &dev))) { emit("aerr out%d perangkat keluaran tidak ada", o->bus); CoUninitialize(); return; }
  ComPtr<IAudioClient> ac; if (FAILED(dev->Activate(__uuidof(IAudioClient), CLSCTX_ALL, nullptr, (void**)ac.GetAddressOf()))) { emit("aerr out%d tidak bisa dibuka", o->bus); CoUninitialize(); return; }
  WAVEFORMATEXTENSIBLE wf{}; wf.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE; wf.Format.nChannels = 2; wf.Format.nSamplesPerSec = amix::RATE;
  wf.Format.wBitsPerSample = 32; wf.Format.nBlockAlign = 8; wf.Format.nAvgBytesPerSec = amix::RATE * 8; wf.Format.cbSize = 22;
  wf.Samples.wValidBitsPerSample = 32; wf.dwChannelMask = SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT; wf.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
  HRESULT hr = ac->Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 500000, 0, (WAVEFORMATEX*)&wf, nullptr);
  ComPtr<IAudioRenderClient> rc; UINT32 cap = 0;
  if (FAILED(hr) || FAILED(ac->GetBufferSize(&cap)) || FAILED(ac->GetService(IID_PPV_ARGS(&rc)))) { emit("aerr out%d format 0x%08lx", o->bus, (unsigned long)hr); CoUninitialize(); return; }
  ac->Start(); emit("aok out%d %u", o->bus, cap);
  while (!o->stop) {
    UINT32 pad = 0; if (FAILED(ac->GetCurrentPadding(&pad))) { emit("aerr out%d perangkat terputus", o->bus); break; }
    UINT32 n = cap - pad; const UINT32 keep = amix::RATE / 20; // isi sampai ±50 ms
    if (pad < keep && n) {
      n = std::min(n, keep - pad); BYTE* p = nullptr;
      if (SUCCEEDED(rc->GetBuffer(n, &p))) {
        float* f = (float*)p; std::lock_guard<std::mutex> l(o->mx);
        const size_t have = std::min<size_t>(o->q.size(), (size_t)n * 2);
        std::copy(o->q.begin(), o->q.begin() + have, f); o->q.erase(o->q.begin(), o->q.begin() + have);
        std::fill(f + have, f + n * 2, 0.f);
        rc->ReleaseBuffer(n, 0);
      }
    }
    Sleep(5);
  }
  ac->Stop(); CoUninitialize();
}
static void aoutSet(int bus, const std::wstring& name) {
  std::lock_guard<std::mutex> l(g_aoutMx);
  if (g_aout[bus]) { g_aout[bus]->stop = true; g_aout[bus].reset(); }
  if (name.empty()) return;
  auto o = std::make_shared<AOut>(); o->bus = bus; o->want = name; g_aout[bus] = o;
  std::thread(aoutThread, o).detach();
}

// ---- utas mixer: blok 10 ms mengikuti jam dinding
// file impulse response → PCM float (Media Foundation) → inti mixer (resample ke 48 kHz di amix::fx::irPut)
static void irLoadThread(std::string nameHex, std::wstring path) {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  bool ok = false; std::string err = "tidak bisa dibuka";
  ComPtr<IMFSourceReader> rd;
  if (SUCCEEDED(MFCreateSourceReaderFromURL(path.c_str(), nullptr, &rd))) {
    const DWORD AS = (DWORD)MF_SOURCE_READER_FIRST_AUDIO_STREAM;
    rd->SetStreamSelection((DWORD)MF_SOURCE_READER_ALL_STREAMS, FALSE); rd->SetStreamSelection(AS, TRUE);
    ComPtr<IMFMediaType> out; MFCreateMediaType(&out); out->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio); out->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_Float);
    if (SUCCEEDED(rd->SetCurrentMediaType(AS, nullptr, out.Get()))) {
      ComPtr<IMFMediaType> cur; rd->GetCurrentMediaType(AS, &cur); UINT32 rate = 48000, ch = 2; cur->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &rate); cur->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &ch);
      std::vector<float> pcm;
      for (;;) {
        DWORD si = 0, fl = 0; LONGLONG ts = 0; ComPtr<IMFSample> smp;
        if (FAILED(rd->ReadSample(AS, 0, &si, &fl, &ts, &smp)) || (fl & (MF_SOURCE_READERF_ERROR | MF_SOURCE_READERF_ENDOFSTREAM))) break;
        if (!smp) continue; ComPtr<IMFMediaBuffer> mb; if (FAILED(smp->ConvertToContiguousBuffer(&mb))) continue;
        BYTE* p = nullptr; DWORD len = 0; if (FAILED(mb->Lock(&p, nullptr, &len))) continue;
        pcm.insert(pcm.end(), (float*)p, (float*)p + len / 4); mb->Unlock();
        if (pcm.size() > (size_t)rate * ch * 12) break; // IR maks. 12 dtk
      }
      if (ch >= 1 && pcm.size() >= ch) { amix::fx::irPut(nameHex, (int)rate, (int)ch, pcm.data(), pcm.size() / ch); ok = true; }
      else err = "isi kosong";
    } else err = "format tidak didukung";
  }
  if (ok) { g_amix.fxReprepare(); emit("airok %s", nameHex.c_str()); } else emit("airerr %s %s", nameHex.c_str(), err.c_str());
  CoUninitialize();
}
static void amixThread() {
  timeBeginPeriod(1);
  double t0 = nowMs(), lvlAt = t0; unsigned long long done = 0;
  std::vector<uint8_t> s16(amix::BLK * 4);
  while (!g_quit && g_amixRun) {
    const unsigned long long due = (unsigned long long)((nowMs() - t0) / 10.0);
    if (due > done + 50) done = due - 1; // tertinggal jauh (mesin tersendat) → jangan mengejar beruntun
    while (done < due) {
      if (g_loudReset.exchange(false)) g_amix.loud.reset();
      g_amix.block(); done++; g_amixBlocks++;
      { std::map<std::string, std::vector<float>> mo; { std::lock_guard<std::mutex> l(g_amix.mmMx); mo = g_amix.mmOut; }
        for (auto& kv : mo) { int16_t nb[amix::BLK * 2]; for (int i = 0; i < amix::BLK * 2; i++) nb[i] = (int16_t)std::lround(std::max(-1.f, std::min(1.f, kv.second[i])) * 32767.f); pcmSend("_mm" + kv.first, amix::RATE, 2, nb, amix::BLK); } }
      if (g_amm) { int16_t nb[amix::BLK * 2]; for (int i = 0; i < amix::BLK * 2; i++) nb[i] = (int16_t)std::lround(std::max(-1.f, std::min(1.f, g_amix.nat[i])) * 32767.f); pcmSend("_nat", amix::RATE, 2, nb, amix::BLK); }
      if (g_amix.loud.fresh) {
        g_amix.loud.fresh = false; auto& L = g_amix.loud;
        auto d = [](float v) { return std::isfinite(v) && v > -99.f ? (int)std::lround(v * 10) : -999; };
        const float gr = g_amix.mlim.grMin < 0.9999f ? amix::linDb(g_amix.mlim.grMin) : 0.f; g_amix.mlim.grMin = 1;
        emit("aloud %d %d %d %d %d %d %d", d(L.M), d(L.S), d(L.I), d(L.TP), d(L.TPmax), (int)std::lround(L.dur * 10), (int)std::lround(gr * 10));
      }
      if (g_amixOn) { // Master → output native (dijalankan di utas utama bersama perintah lain)
        int16_t* p = (int16_t*)s16.data();
        for (int i = 0; i < amix::BLK * 2; i++) p[i] = (int16_t)std::lround(std::max(-1.f, std::min(1.f, g_amix.out[g_amixBus][i])) * 32767.f);
        std::lock_guard<std::mutex> l(g_qMx); g_q.push_back(Cmd{ "amixo", s16 });
      }
      { std::vector<std::string> iso; { std::lock_guard<std::mutex> li(g_isoMx); iso = g_isoIds; }
        for (auto& id : iso) { // rekam ISO: suara mentah sumber itu sendiri (tidak ikut fader / Auto / mute siaran)
          auto s = g_amix.get(id, false); if (!s) continue;
          std::vector<uint8_t> b(amix::BLK * 4); int16_t* p = (int16_t*)b.data(); bool ok;
          { std::lock_guard<std::mutex> ls(s->mx); ok = s->rawOk; if (ok) for (int i = 0; i < amix::BLK * 2; i++) p[i] = (int16_t)std::lround(std::max(-1.f, std::min(1.f, s->raw[i])) * 32767.f); }
          if (ok) { std::lock_guard<std::mutex> lq(g_qMx); g_q.push_back(Cmd{ "amixi " + id, std::move(b) }); }
        } }
      std::lock_guard<std::mutex> l(g_aoutMx);
      for (int b = 0; b <= amix::NBUS; b++) if (g_aout[b]) {
        auto& o = *g_aout[b]; std::lock_guard<std::mutex> lo(o.mx);
        o.q.insert(o.q.end(), g_amix.out[b], g_amix.out[b] + amix::BLK * 2);
        if (o.q.size() > (size_t)amix::RATE / 2) o.q.erase(o.q.begin(), o.q.begin() + (o.q.size() - amix::RATE / 10)); // perangkat lambat → buang
      }
    }
    if (nowMs() - lvlAt >= 50) {
      static int fxN = 0; if (++fxN % 2 == 0) { const std::string m = g_amix.fxMeters(); static std::string lastM; if (!m.empty() || !lastM.empty()) emit("afxgr %s", m.empty() ? "-" : m.c_str()); lastM = m; }
      lvlAt = nowMs(); std::string ln = "alvl";
      auto db = [](float v) { return (int)std::lround(std::max(-600.f, amix::linDb(v) * 10.f)); };
      { std::lock_guard<std::mutex> l(g_amix.mx);
        for (auto& kv : g_amix.srcs) { auto& s = *kv.second; std::lock_guard<std::mutex> ls(s.mx); char b[96]; snprintf(b, sizeof b, " %s=%d,%d", kv.first.c_str(), db(s.pk[0]), db(s.pk[1])); ln += b; } }
      ln += " |"; for (int b = 0; b < amix::NBUS; b++) { char x[40]; snprintf(x, sizeof x, " %d=%d,%d", b, db(g_amix.bus[b].pk[0]), db(g_amix.bus[b].pk[1])); ln += x; }
      if (ln.size() < 1900) emit("%s", ln.c_str());
    }
    Sleep(2);
  }
  timeEndPeriod(1);
}
static void amixStart() { bool f = false; if (g_amixRun.compare_exchange_strong(f, true)) std::thread(amixThread).detach(); }

// ---- tangkap perangkat audio (mic / line in) sebagai sumber mixer
static std::map<std::string, std::shared_ptr<Cam>> g_ain;
static void ainSet(const std::string& id, const std::string& label) {
  auto it = g_ain.find(id);
  if (it != g_ain.end()) { auto c = it->second; if (c->aStop) *c->aStop = true; if (c->asrc) c->asrc->Shutdown(); g_ain.erase(it); }
  if (label.empty()) { g_amix.del(id); return; }
  if (!initMF()) { emit("aerr %s Media Foundation tidak tersedia", id.c_str()); return; }
  { auto s = g_amix.get(id, true); std::lock_guard<std::mutex> l(s->mx); s->local = true; }
  auto c = std::make_shared<Cam>(); c->id = id; g_ain[id] = c; amixStart();
  camAudioOn(c, id, label);
}

static bool amixCommand(const std::string& c, std::istringstream& is, const std::vector<uint8_t>& data) {
  if (c == "amixo") { oAudio(data); return true; }
  if (c == "amixi") { std::string id; is >> id; oAudio(data, id); return true; }
  if (c == "amix") { int on = 0, b = 0; is >> on; if (!(is >> b)) b = 0; g_amixBus = std::max(0, std::min(amix::NBUS - 1, b)); g_amixOn = on != 0; if (on) amixStart(); emit("amix %d %d", on ? 1 : 0, (int)g_amixBus); return true; }
  if (c == "aset") { std::string id, kv; is >> id >> kv; if (id.empty() || id.size() > 64) return true; auto s = g_amix.get(id, true); std::lock_guard<std::mutex> l(s->mx); amix::Mixer::setSrc(*s, kv); return true; }
  if (c == "abus") { int b = -1; std::string kv; is >> b >> kv; if (b == 0) g_amix.setMaster(kv); else if (b > 0 && b < amix::NBUS) amix::Mixer::setBus(g_amix.bus[b], kv); return true; }
  if (c == "amm2") { std::string id; int on = 0; is >> id >> on; if (!id.empty()) { amixStart(); std::lock_guard<std::mutex> l(g_amix.mmMx); auto& v = g_amix.mmIds; v.erase(std::remove(v.begin(), v.end(), id), v.end()); if (on) v.push_back(id); } return true; }
  if (c == "amm") { int on = 0; is >> on; g_amm = on != 0; if (on) amixStart(); return true; }
  if (c == "aloudreset") { g_loudReset = true; return true; }
  if (c == "afx") { std::string id, hx; is >> id >> hx; const std::string spec = unhex(hx); if (!id.empty()) { amixStart(); g_amix.setFx(id, spec.empty() ? "-" : spec); } return true; }
  if (c == "airload") { std::string nh, ph; is >> nh >> ph; if (!nh.empty() && !ph.empty()) std::thread(irLoadThread, nh, widen(unhex(ph))).detach(); return true; }
  if (c == "aout") { int b = -1; std::string h; is >> b >> h; if (b >= 0 && b <= amix::NBUS) { amixStart(); aoutSet(b, widen(unhex(h))); } return true; }
  if (c == "ain") { std::string id, h; is >> id >> h; if (!id.empty() && id.size() <= 64) ainSet(id, unhex(h)); return true; }
  if (c == "adel") { std::string id; is >> id; g_amix.del(id); return true; }
  if (c == "apcm") {
    std::string id; UINT rate = 48000, ch = 2; size_t n = 0; is >> id >> rate >> ch >> n;
    if (!id.empty() && id.size() <= 64 && ch >= 1 && ch <= 8 && rate >= 8000 && rate <= 192000 && data.size() >= 2) { amixStart(); amixFeed(id, rate, ch, (const int16_t*)data.data(), data.size() / 2 / ch); }
    return true;
  }
  return false;
}
