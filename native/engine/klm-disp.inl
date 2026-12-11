// ---- Tampilan dalam halaman (cara KLM PRO): mesin menyusun Preview / Program / kartu input, hasilnya dikirim ke halaman KLM
// sebagai tekstur bersama dan digambar di kanvas DOM biasa. Tidak ada jendela native di atas KLM → tidak ada bayangan yang
// tertinggal saat digulir / jendela digeser, tidak ada kedip saat menu menutupi monitor.
//   dexp <pvw|pgm> <w> <h>                   ekspor monitor pada ukuran tampil (0 0 = mati)
//   dcard <id> <src|-> <w> <h> <every>       ekspor kartu input (src digambar penuh), digambar tiap <every> frame
//   dcardoff <id|*>
// Protokol frame sama dengan kamera: "cbuf @<nama> gen slot handle w h" lalu "cfr @<nama> gen slot seq"; KLM membalas crel.
struct DExp {
  struct Slot { ComPtr<ID3D11Texture2D> tex; ComPtr<ID3D11RenderTargetView> rtv; HANDLE h = nullptr; bool busy = false; } ring[3];
  int gen = 0; UINT rw = 0, rh = 0, w = 0, h = 0; unsigned long long seq = 0;
  std::string src; int every = 1; unsigned long long last = 0;
};
static std::map<std::string, DExp> g_dexp; // "@pvw", "@pgm", "@q<id kartu>"
static bool dexpOn(const char* n) { auto it = g_dexp.find(n); return it != g_dexp.end() && it->second.w >= 8; }
static void dexpDrop(DExp& d) { for (auto& sl : d.ring) { if (sl.h) CloseHandle(sl.h); sl = DExp::Slot(); } d.rw = d.rh = 0; }
// slot kosong siap ditulis (cincin dibuat ulang bila ukuran berubah); -1 = KLM masih memegang ketiganya → frame dilewati
static int dexpSlot(const std::string& name, DExp& d) {
  if (d.rw != d.w || d.rh != d.h || !d.ring[0].tex) {
    dexpDrop(d); d.gen++; d.rw = d.w; d.rh = d.h;
    for (int i = 0; i < 3; i++) {
      D3D11_TEXTURE2D_DESC t{}; t.Width = d.w; t.Height = d.h; t.MipLevels = 1; t.ArraySize = 1; t.Format = DXGI_FORMAT_B8G8R8A8_UNORM; t.SampleDesc.Count = 1;
      t.Usage = D3D11_USAGE_DEFAULT; t.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET; t.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;
      auto& sl = d.ring[i]; ComPtr<IDXGIResource1> r1;
      if (FAILED(g_dev->CreateTexture2D(&t, nullptr, &sl.tex)) || FAILED(g_dev->CreateRenderTargetView(sl.tex.Get(), nullptr, &sl.rtv)) || FAILED(sl.tex.As(&r1)) ||
          FAILED(r1->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr, &sl.h))) {
        emit("camerr %s tekstur bersama tidak didukung GPU ini", name.c_str()); dexpDrop(d); d.w = d.h = 0; return -1;
      }
      emit("cbuf %s %d %d %llu %u %u", name.c_str(), d.gen, i, (unsigned long long)(uintptr_t)sl.h, d.w, d.h);
    }
  }
  for (int i = 0; i < 3; i++) if (!d.ring[i].busy) return i;
  return -1;
}
// Frame dikirim ke KLM setelah GPU selesai menulisnya. Tidak ditunggu dengan putaran sibuk (di PC tanpa GPU itu memakan
// waktu CPU mesin): penanda GPU dicek di frame berikutnya, sementara itu tampilan tidak menggambar frame baru.
static ComPtr<ID3D11Query> g_dq; static std::vector<std::string> g_dpend;
static void dispTick() {
  if (!g_dpend.empty()) {
    if (g_dq && g_ctx->GetData(g_dq.Get(), nullptr, 0, D3D11_ASYNC_GETDATA_DONOTFLUSH) == S_FALSE) return; // GPU belum selesai
    for (auto& e : g_dpend) emit("%s", e.c_str());
    g_dpend.clear();
  }
  if (g_dexp.empty()) return;
  if (!g_dq) { D3D11_QUERY_DESC qd{ D3D11_QUERY_EVENT, 0 }; g_dev->CreateQuery(&qd, &g_dq); }
  std::vector<std::string>& evs = g_dpend;
  ID3D11ShaderResourceView* none = nullptr;
  // kartu: paling lama belum digambar dulu, paling banyak 2 kartu per frame (cara KLM PRO) → beban tetap ringan walau kartu banyak
  std::vector<std::pair<unsigned long long, DExp*>> due;
  for (auto& kv : g_dexp) { DExp& d = kv.second; if (kv.first != "@pvw" && kv.first != "@pgm" && !d.src.empty() && d.w >= 8 && g_frameNo - d.last >= (unsigned long long)d.every) due.push_back({ d.last, &d }); }
  std::sort(due.begin(), due.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
  std::set<DExp*> pick; for (size_t i = 0; i < due.size() && i < 2; i++) pick.insert(due[i].second);
  const unsigned long long monEvery = g_fps > 30 ? (g_fps + 29) / 30 : 1; // monitor di halaman: ±30 fps cukup mulus, output 50/60 fps tidak menggandakan beban
  for (auto& kv : g_dexp) {
    const std::string& name = kv.first; DExp& d = kv.second;
    if (d.w < 8 || d.h < 8) continue;
    const bool mon = name == "@pvw" || name == "@pgm";
    if (!mon && !pick.count(&d)) continue;
    if (mon && g_frameNo - d.last < monEvery) continue;
    Bus& b = name == "@pgm" ? g_pgm : g_pvw;
    if (mon && !b.rtSrv) continue;
    const int slot = dexpSlot(name, d); if (slot < 0) continue;
    auto& sl = d.ring[slot];
    pipeline(); g_ctx->PSSetShaderResources(0, 1, &none);
    g_ctx->OMSetRenderTargets(1, sl.rtv.GetAddressOf(), nullptr); viewport(d.w, d.h);
    float black[4] = { 0, 0, 0, 1 }; g_ctx->ClearRenderTargetView(sl.rtv.Get(), black);
    if (mon) { // monitor: hasil susunan bus diperkecil halus ke ukuran tampil (sama dengan present())
      D3D11_TEXTURE2D_DESC bd{}; b.rt->GetDesc(&bd);
      double scale = std::max((double)bd.Width / d.w, (double)bd.Height / d.h);
      int n = (int)std::ceil(scale); n = n < 1 ? 1 : n > 6 ? 6 : n;
      float dst[4] = { -1, 1, 1, -1 }, uv[4] = { 0, 0, 1, 1 }, col[4] = { 1, 1, 1, 1 }, p2[4] = { 1.0f / d.w, 1.0f / d.h, (float)n, 0 };
      setCB(dst, uv, col, p2);
      g_ctx->PSSetShader(n > 1 ? g_psDown.Get() : g_psTex.Get(), nullptr, 0);
      g_ctx->PSSetShaderResources(0, 1, b.rtSrv.GetAddressOf());
      g_ctx->Draw(4, 0);
      g_ctx->PSSetShaderResources(0, 1, &none);
    } else { // kartu: sumber digambar langsung di ukuran kartu
      const UINT oW = g_W, oH = g_H; g_W = d.w; g_H = d.h; g_G = Aff(); clipOff();
      drawInput(d.src, Rc{ 0, 0, (double)d.w, (double)d.h }, 1, Mask{}, 0);
      g_W = oW; g_H = oH;
    }
    sl.busy = true; d.seq++; d.last = g_frameNo;
    char e[200]; snprintf(e, sizeof e, "cfr %s %d %d %llu", name.c_str(), d.gen, slot, d.seq); evs.push_back(e);
  }
  if (evs.empty()) return;
  if (g_dq) { g_ctx->End(g_dq.Get()); g_ctx->Flush(); } // dikirim di frame berikutnya setelah penanda ini selesai
  else { for (auto& e : evs) emit("%s", e.c_str()); evs.clear(); }
}
static bool dispCommand(const std::string& c, std::istringstream& is) {
  if (c == "dexp") {
    std::string bn; UINT w = 0, h = 0; is >> bn >> w >> h; if (bn != "pvw" && bn != "pgm") return true;
    const std::string name = "@" + bn;
    if (w < 8 || h < 8) { auto it = g_dexp.find(name); if (it != g_dexp.end()) { dexpDrop(it->second); g_dexp.erase(it); } return true; }
    DExp& d = g_dexp[name]; d.w = std::min<UINT>(w & ~1u, 3840); d.h = std::min<UINT>(h & ~1u, 2160); return true;
  }
  if (c == "dcard") {
    std::string id, src; UINT w = 0, h = 0; int every = 1; is >> id >> src >> w >> h >> every;
    if (id.empty() || id.size() > 48) return true;
    const std::string name = "@" + id;
    if (src == "-" || src.empty() || w < 8 || h < 8) { auto it = g_dexp.find(name); if (it != g_dexp.end()) it->second.src.clear(); return true; }
    DExp& d = g_dexp[name]; d.src = src; d.w = std::min<UINT>(w & ~1u, 1280); d.h = std::min<UINT>(h & ~1u, 720); d.every = every < 1 ? 1 : every > 30 ? 30 : every;
    return true;
  }
  if (c == "dcardoff") {
    std::string id; is >> id;
    for (auto it = g_dexp.begin(); it != g_dexp.end();) {
      const bool card = it->first != "@pvw" && it->first != "@pgm";
      if (card && (id == "*" || it->first == "@" + id)) { dexpDrop(it->second); it = g_dexp.erase(it); } else ++it;
    }
    return true;
  }
  return false;
}
static bool dispRelease(const std::string& id, int gen, int slot) {
  auto it = g_dexp.find(id); if (it == g_dexp.end()) return id.size() && id[0] == '@';
  if (it->second.gen == gen && slot >= 0 && slot < 3) it->second.ring[slot].busy = false;
  return true;
}
