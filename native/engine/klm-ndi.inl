// KLM Native N4 — pengirim NDI langsung dari mesin (video GPU → BGRA, audio Master), termasuk Fill & Key (alfa)
// NDI Runtime (gratis, ndi.video) dimuat dinamis: Processing.NDI.Lib.x64.dll. Struktur di bawah mengikuti ABI NDI SDK v5/v6
// (sama dengan definisi koffi di electron/ndi-worker.js). Tanpa runtime: perintah "ndi" menjawab ndierr, mesin tetap jalan.
//   ndi <id> <namaHex> <W> <H> <pgm|key|idSumber> [fps]   mulai (key = overlay + grafis UTC di atas latar transparan, BGRA)
//   ndi <id> -                                            berhenti
// Peristiwa: ndiok <id> <namaHex> • ndierr <id> <pesan> • ndist <id> <penonton> <frame> (tiap ±2 dtk)
struct NDIlib_send_create_t { const char* p_ndi_name; const char* p_groups; bool clock_video; bool clock_audio; };
struct NDIlib_video_frame_v2_t { int xres, yres; uint32_t FourCC; int frame_rate_N, frame_rate_D; float picture_aspect_ratio; int frame_format_type; int64_t timecode; uint8_t* p_data; int line_stride_in_bytes; const char* p_metadata; int64_t timestamp; };
struct NDIlib_audio_frame_v2_t { int sample_rate, no_channels, no_samples; int64_t timecode; float* p_data; int channel_stride_in_bytes; const char* p_metadata; int64_t timestamp; };
struct NdiApi {
  HMODULE h = nullptr; bool tried = false; std::string err;
  bool (*init)() = nullptr;
  void* (*sendCreate)(const NDIlib_send_create_t*) = nullptr;
  void (*sendDestroy)(void*) = nullptr;
  void (*sendVideoAsync)(void*, const NDIlib_video_frame_v2_t*) = nullptr;
  void (*sendAudio)(void*, const NDIlib_audio_frame_v2_t*) = nullptr;
  int (*conns)(void*, uint32_t) = nullptr;
} g_ndiApi;
static bool ndiLoad() {
  NdiApi& A = g_ndiApi; if (A.h) return true; if (A.tried) return false; A.tried = true;
  std::vector<std::wstring> dirs;
  for (const wchar_t* e : { L"NDI_RUNTIME_DIR_V6", L"NDI_RUNTIME_DIR_V5" }) { wchar_t b[MAX_PATH]; DWORD n = GetEnvironmentVariableW(e, b, MAX_PATH); if (n && n < MAX_PATH) dirs.push_back(b); }
  for (const wchar_t* d : { L"C:\\Program Files\\NDI\\NDI 6 Runtime\\v6", L"C:\\Program Files\\NDI\\NDI 5 Runtime\\v5", L"C:\\Program Files\\NDI\\NDI 6 Tools\\Runtime", L"C:\\Program Files\\NDI\\NDI 5 Tools\\Runtime" }) dirs.push_back(d);
  for (auto& d : dirs) { A.h = LoadLibraryW((d + L"\\Processing.NDI.Lib.x64.dll").c_str()); if (A.h) break; }
  if (!A.h) A.h = LoadLibraryW(L"Processing.NDI.Lib.x64.dll");
  if (!A.h) { A.err = "NDI Runtime tidak ditemukan — instal NDI Tools / NDI Runtime (gratis) dari ndi.video"; return false; }
  A.init = (bool (*)())GetProcAddress(A.h, "NDIlib_initialize");
  A.sendCreate = (void* (*)(const NDIlib_send_create_t*))GetProcAddress(A.h, "NDIlib_send_create");
  A.sendDestroy = (void (*)(void*))GetProcAddress(A.h, "NDIlib_send_destroy");
  A.sendVideoAsync = (void (*)(void*, const NDIlib_video_frame_v2_t*))GetProcAddress(A.h, "NDIlib_send_send_video_async_v2");
  A.sendAudio = (void (*)(void*, const NDIlib_audio_frame_v2_t*))GetProcAddress(A.h, "NDIlib_send_send_audio_v2");
  A.conns = (int (*)(void*, uint32_t))GetProcAddress(A.h, "NDIlib_send_get_no_connections");
  if (!A.init || !A.sendCreate || !A.sendDestroy || !A.sendVideoAsync || !A.sendAudio) { A.err = "NDI Runtime versi lama (fungsi tidak lengkap)"; FreeLibrary(A.h); A.h = nullptr; return false; }
  if (!A.init()) { A.err = "CPU tidak didukung NDI"; FreeLibrary(A.h); A.h = nullptr; return false; }
  return true;
}
struct NdiOut {
  std::string id, name, mode; void* s = nullptr; UINT w = 0, h = 0, fps = 30; double lastV = 0, statAt = 0; unsigned long long frames = 0;
  std::unique_ptr<Bus> bus;                           // Program diskalakan / input / Fill & Key
  ComPtr<ID3D11Texture2D> un; ComPtr<ID3D11RenderTargetView> unRtv; // key: alfa lurus (psUnpm)
  ComPtr<ID3D11Texture2D> stg[3]; int si = 0, filled = 0;
  std::vector<uint8_t> buf[2]; int bi = 0;
};
static std::map<std::string, std::unique_ptr<NdiOut>> g_ndi;
static void ndiStop(const std::string& id) {
  auto it = g_ndi.find(id); if (it == g_ndi.end()) return;
  if (it->second->s) { g_ndiApi.sendVideoAsync(it->second->s, nullptr); g_ndiApi.sendDestroy(it->second->s); } // null = tunggu frame async selesai
  g_ndi.erase(it); emit("ndioff %s", id.c_str());
}
static void ndiCommand(std::istringstream& is) {
  std::string id, nh; is >> id >> nh; if (id.empty() || id.size() > 32) return;
  if (nh == "-") { ndiStop(id); return; }
  UINT w = 0, h = 0, f = 0; std::string mode; is >> w >> h >> mode >> f;
  if (!ndiLoad()) { emit("ndierr %s %s", id.c_str(), g_ndiApi.err.c_str()); return; }
  ndiStop(id);
  auto o = std::make_unique<NdiOut>(); o->id = id; o->name = unhex(nh); o->mode = mode.empty() ? "pgm" : mode;
  o->w = (w ? w : g_W) & ~1u; o->h = (h ? h : g_H) & ~1u; o->fps = f ? f : g_fps;
  NDIlib_send_create_t sc{ o->name.c_str(), nullptr, false, false };
  o->s = g_ndiApi.sendCreate(&sc);
  if (!o->s) { emit("ndierr %s pengirim NDI tidak bisa dibuat", id.c_str()); return; }
  if (o->mode == "key") { o->bus = std::make_unique<Bus>(); o->bus->name = "ndikey"; o->bus->keyOnly = true; o->w = g_W; o->h = g_H; }
  else if (o->mode != "pgm" || o->w != g_W || o->h != g_H) { o->bus = std::make_unique<Bus>(); o->bus->name = "ndi"; o->bus->id = o->mode == "pgm" ? "@pgm" : o->mode; o->bus->cw = o->w; o->bus->ch = o->h; }
  emit("ndiok %s %s", id.c_str(), hexOf(o->name).c_str());
  g_ndi[id] = std::move(o);
}
static void ndiTick(double now) {
  for (auto& kv : g_ndi) {
    NdiOut& o = *kv.second;
    if (now - o.lastV < 1000.0 / o.fps - 1) continue;
    o.lastV = now;
    ID3D11Texture2D* src = nullptr;
    if (o.bus) { compose(*o.bus, o.bus->keyOnly); src = o.bus->rt.Get(); }
    else src = g_pgm.rt.Get();
    if (!src) continue;
    D3D11_TEXTURE2D_DESC d{}; src->GetDesc(&d);
    if (o.mode == "key" && o.bus->rtSrv) { // alfa ter-premultiply → alfa lurus (NDI BGRA tidak ter-premultiply)
      if (!o.un) { D3D11_TEXTURE2D_DESC u = d; u.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE; u.MiscFlags = 0; u.CPUAccessFlags = 0; u.Usage = D3D11_USAGE_DEFAULT;
        if (SUCCEEDED(g_dev->CreateTexture2D(&u, nullptr, &o.un))) g_dev->CreateRenderTargetView(o.un.Get(), nullptr, &o.unRtv); }
      if (o.unRtv) {
        ID3D11ShaderResourceView* none = nullptr; g_ctx->PSSetShaderResources(0, 1, &none);
        g_ctx->OMSetRenderTargets(1, o.unRtv.GetAddressOf(), nullptr); viewport(d.Width, d.Height);
        float z[4] = { 0, 0, 0, 0 }; g_ctx->ClearRenderTargetView(o.unRtv.Get(), z);
        float dst[4] = { -1, 1, 1, -1 }, uv[4] = { 0, 0, 1, 1 }, col[4] = { 1, 1, 1, 1 }, p2[4] = { 0, 0, 1, 0 };
        setCB(dst, uv, col, p2); g_ctx->OMSetBlendState(nullptr, nullptr, 0xffffffff);
        g_ctx->PSSetShader(g_psUnpm.Get(), nullptr, 0); g_ctx->PSSetShaderResources(0, 1, o.bus->rtSrv.GetAddressOf()); g_ctx->Draw(4, 0);
        g_ctx->PSSetShaderResources(0, 1, &none); pipeline();
        src = o.un.Get();
      }
    }
    // salin ke tekstur staging bergilir (3) → baca yang 2 frame lalu (tanpa menunggu GPU)
    auto& st = o.stg[o.si % 3];
    if (!st) { D3D11_TEXTURE2D_DESC s2 = d; s2.Usage = D3D11_USAGE_STAGING; s2.BindFlags = 0; s2.CPUAccessFlags = D3D11_CPU_ACCESS_READ; s2.MiscFlags = 0; g_dev->CreateTexture2D(&s2, nullptr, &st); }
    if (!st) continue;
    g_ctx->CopyResource(st.Get(), src);
    o.si++; if (o.filled < 3) o.filled++;
    if (o.filled < 3) continue;
    auto& rd = o.stg[o.si % 3]; // tertua
    D3D11_MAPPED_SUBRESOURCE m{};
    if (FAILED(g_ctx->Map(rd.Get(), 0, D3D11_MAP_READ, D3D11_MAP_FLAG_DO_NOT_WAIT, &m))) continue;
    auto& b = o.buf[o.bi ^= 1]; b.resize((size_t)d.Width * d.Height * 4);
    for (UINT y = 0; y < d.Height; y++) memcpy(b.data() + (size_t)y * d.Width * 4, (const uint8_t*)m.pData + (size_t)y * m.RowPitch, (size_t)d.Width * 4);
    g_ctx->Unmap(rd.Get(), 0);
    NDIlib_video_frame_v2_t v{}; v.xres = (int)d.Width; v.yres = (int)d.Height;
    v.FourCC = o.mode == "key" ? 0x41524742u /* BGRA */ : 0x58524742u /* BGRX */;
    v.frame_rate_N = (int)o.fps * 1000; v.frame_rate_D = 1000; v.picture_aspect_ratio = (float)d.Width / d.Height; v.frame_format_type = 1;
    v.timecode = INT64_MAX; v.p_data = b.data(); v.line_stride_in_bytes = (int)d.Width * 4; v.timestamp = 0;
    g_ndiApi.sendVideoAsync(o.s, &v); o.frames++;
    if (now - o.statAt > 2000) { o.statAt = now; emit("ndist %s %d %llu", o.id.c_str(), g_ndiApi.conns ? g_ndiApi.conns(o.s, 0) : -1, o.frames); }
  }
}
static void ndiAudio(const std::vector<uint8_t>& pcm) {
  if (g_ndi.empty() || pcm.size() < 4) return;
  const int n = (int)(pcm.size() / 4); const int16_t* s = (const int16_t*)pcm.data();
  std::vector<float> pl((size_t)n * 2);
  for (int i = 0; i < n; i++) { pl[i] = s[i * 2] / 32768.f; pl[(size_t)n + i] = s[i * 2 + 1] / 32768.f; } // planar float
  NDIlib_audio_frame_v2_t a{}; a.sample_rate = 48000; a.no_channels = 2; a.no_samples = n; a.timecode = INT64_MAX; a.p_data = pl.data(); a.channel_stride_in_bytes = n * 4;
  for (auto& kv : g_ndi) if (kv.second->mode != "key" && kv.second->s) g_ndiApi.sendAudio(kv.second->s, &a); // Fill & Key: video saja
}
