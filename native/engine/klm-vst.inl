// KLM Native — plugin VST3/VST2 dijalankan dari mesin (Tahap 1 selesai: rak efek ber-VST tidak lagi lewat tampilan).
// Mesin menjalankan helper klm-vsthost.exe (proses terpisah per plugin; plugin crash → suara asli tetap diteruskan) dan
// bicara langsung lewat pipa: blok audio 256 sampel dikirim dari utas mixer, hasilnya kembali dengan latensi tetap
// L blok (adaptif, sama seperti AudioWorklet klm-vst di tampilan). Editor, parameter & state diminta tampilan lewat perintah.
//
// Perintah:
//   vstnew <inst> <exeHex> <pathHex> <format> <titleHex>   jalankan plugin
//   vstdel <inst>                                          hentikan
//   vsted <inst> <0|1|2>                                   tutup / buka / toggle editor
//   vstbyp <inst> <0|1>   •  vstpar <inst> <pid> <v>       bypass • set parameter (0..1)
//   vstget <inst> <rid>                                    minta state → vststate <rid> <b64>… (dipotong per 3000 char) + vststend <rid>
//   vstld <inst> <hexPotongan>  …  vstldend <inst> <rid>   pasang state (byte dalam beberapa baris) → vstok <rid> <0|1>
//   vstplist <inst> <rid>                                  daftar parameter → vstplist <rid> <jsonHex>
// Event: vstinfo <inst> <jsonHex> • vstdirty <inst> • vsteditor <inst> <0|1> • vstexit <inst> <kode> • vstlog <inst> <hex>
#include <deque>

namespace kvst {
static const int B = 256;
struct Inst {
  std::string id; HANDLE proc = nullptr, in = nullptr, out = nullptr; std::mutex wmx, amx, rmx;
  std::map<uint32_t, std::vector<float>> wet; std::atomic<bool> alive{ true }, ok{ false }; std::atomic<int> inflight{ 0 };
  std::deque<std::pair<char, std::string>> replies; // (tipe jawaban yang ditunggu, rid)
  std::string ldBuf; std::atomic<long long> dropped{ 0 }, under{ 0 };
};
static std::mutex g_mx; static std::map<std::string, std::shared_ptr<Inst>> g_inst;
static std::shared_ptr<Inst> get(const std::string& id) { std::lock_guard<std::mutex> l(g_mx); auto it = g_inst.find(id); return it == g_inst.end() ? nullptr : it->second; }
static std::string hexs(const std::string& s) { static const char* H = "0123456789abcdef"; std::string o; o.reserve(s.size() * 2); for (unsigned char c : s) { o += H[c >> 4]; o += H[c & 15]; } return o; }
static std::string b64(const std::string& s) {
  static const char* T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; std::string o; size_t i = 0;
  for (; i + 2 < s.size(); i += 3) { const unsigned v = ((unsigned char)s[i] << 16) | ((unsigned char)s[i + 1] << 8) | (unsigned char)s[i + 2]; o += T[v >> 18]; o += T[(v >> 12) & 63]; o += T[(v >> 6) & 63]; o += T[v & 63]; }
  if (i + 1 == s.size()) { const unsigned v = (unsigned char)s[i] << 16; o += T[v >> 18]; o += T[(v >> 12) & 63]; o += "=="; }
  else if (i + 2 == s.size()) { const unsigned v = ((unsigned char)s[i] << 16) | ((unsigned char)s[i + 1] << 8); o += T[v >> 18]; o += T[(v >> 12) & 63]; o += T[(v >> 6) & 63]; o += '='; }
  return o;
}
static bool wr(Inst& I, char t, const void* p, size_t n) {
  if (!I.alive) return false;
  std::vector<uint8_t> f(5 + n); const uint32_t len = (uint32_t)(1 + n); memcpy(f.data(), &len, 4); f[4] = (uint8_t)t; if (n) memcpy(f.data() + 5, p, n);
  std::lock_guard<std::mutex> l(I.wmx); DWORD w = 0, done = 0;
  while (done < f.size()) { if (!WriteFile(I.in, f.data() + done, (DWORD)(f.size() - done), &w, nullptr) || !w) { I.alive = false; return false; } done += w; }
  return true;
}
static bool rdN(HANDLE h, void* p, size_t n) { size_t got = 0; while (got < n) { DWORD r = 0; if (!ReadFile(h, (char*)p + got, (DWORD)(n - got), &r, nullptr) || !r) return false; got += r; } return true; }
static void reader(std::shared_ptr<Inst> I) {
  for (;;) {
    uint32_t len = 0; if (!rdN(I->out, &len, 4) || len < 1 || len > 64u * 1024 * 1024) break;
    std::string p(len, '\0'); if (!rdN(I->out, &p[0], len)) break;
    const char t = p[0]; const std::string pl = p.substr(1);
    if (t == 'A' && pl.size() >= 12) {
      uint32_t seq, n, ch; memcpy(&seq, pl.data(), 4); memcpy(&n, pl.data() + 4, 4); memcpy(&ch, pl.data() + 8, 4);
      if (pl.size() >= 12 + (size_t)n * ch * 4) { std::vector<float> f((size_t)n * ch); memcpy(f.data(), pl.data() + 12, f.size() * 4);
        std::lock_guard<std::mutex> l(I->amx); I->wet[seq] = std::move(f); while (I->wet.size() > 64) I->wet.erase(I->wet.begin()); }
      I->inflight = std::max(0, I->inflight - 1);
    } else if (t == 'I') { I->ok = pl.find("\"ok\":true") != std::string::npos; emit("vstinfo %s %s", I->id.c_str(), hexs(pl).c_str()); }
    else if (t == 'D') emit("vstdirty %s", I->id.c_str());
    else if (t == 'W') emit("vsteditor %s %d", I->id.c_str(), pl.find("true") != std::string::npos ? 1 : 0);
    else if (t == 'X') emit("vstlog %s %s", I->id.c_str(), hexs(pl.substr(0, 1500)).c_str());
    else if (t == 'S' || t == 'K' || t == 'p') {
      std::string rid; { std::lock_guard<std::mutex> l(I->rmx); for (auto it = I->replies.begin(); it != I->replies.end(); ++it) if (it->first == t) { rid = it->second; I->replies.erase(it); break; } }
      if (rid.empty()) continue;
      if (t == 'S') { const std::string s = b64(pl); for (size_t i = 0; i < s.size(); i += 3000) emit("vststate %s %s", rid.c_str(), s.substr(i, 3000).c_str()); emit("vststend %s", rid.c_str()); }
      else if (t == 'K') emit("vstok %s %d", rid.c_str(), pl.find("true") != std::string::npos ? 1 : 0);
      else { const std::string h = hexs(pl); for (size_t i = 0; i < h.size(); i += 3000) emit("vstplc %s %s", rid.c_str(), h.substr(i, 3000).c_str()); emit("vstplist %s", rid.c_str()); }
    }
  }
  I->alive = false; DWORD code = 0; if (I->proc) { WaitForSingleObject(I->proc, 1500); GetExitCodeProcess(I->proc, &code); }
  { std::lock_guard<std::mutex> l(I->rmx); for (auto& r : I->replies) emit("vstfail %s", r.second.c_str()); I->replies.clear(); }
  bool mine = false; { std::lock_guard<std::mutex> l(g_mx); auto it = g_inst.find(I->id); if (it != g_inst.end() && it->second == I) { g_inst.erase(it); mine = true; } }
  if (mine) emit("vstexit %s %lu", I->id.c_str(), (unsigned long)code);
  if (I->in) CloseHandle(I->in); if (I->out) CloseHandle(I->out); if (I->proc) CloseHandle(I->proc);
}
static void stop(const std::string& id) {
  std::shared_ptr<Inst> I; { std::lock_guard<std::mutex> l(g_mx); auto it = g_inst.find(id); if (it == g_inst.end()) return; I = it->second; g_inst.erase(it); }
  wr(*I, 'Q', nullptr, 0); HANDLE p = I->proc;
  std::thread([p]() { if (p && WaitForSingleObject(p, 1500) == WAIT_TIMEOUT) TerminateProcess(p, 1); }).detach();
}
static void start(const std::string& id, const std::wstring& exe, const std::wstring& plugin, const std::wstring& fmt, const std::wstring& title) {
  stop(id);
  SECURITY_ATTRIBUTES sa{ sizeof(sa), nullptr, TRUE }; HANDLE inR = nullptr, inW = nullptr, outR = nullptr, outW = nullptr;
  if (!CreatePipe(&inR, &inW, &sa, 1 << 20) || !CreatePipe(&outR, &outW, &sa, 1 << 20)) { emit("vstinfo %s %s", id.c_str(), hexs("{\"ok\":false,\"error\":\"pipa gagal\"}").c_str()); return; }
  SetHandleInformation(inW, HANDLE_FLAG_INHERIT, 0); SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0);
  std::wstring cmd = L"\"" + exe + L"\" --plugin \"" + plugin + L"\" --sr 48000 --block 256";
  if (!title.empty()) cmd += L" --title \"" + title + L"\""; if (!fmt.empty()) cmd += L" --format " + fmt;
  STARTUPINFOW si{}; si.cb = sizeof(si); si.dwFlags = STARTF_USESTDHANDLES; si.hStdInput = inR; si.hStdOutput = outW; si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  PROCESS_INFORMATION pi{}; std::vector<wchar_t> cl(cmd.begin(), cmd.end()); cl.push_back(0);
  const BOOL okp = CreateProcessW(nullptr, cl.data(), nullptr, nullptr, TRUE, 0, nullptr, nullptr, &si, &pi);
  CloseHandle(inR); CloseHandle(outW);
  if (!okp) { CloseHandle(inW); CloseHandle(outR); emit("vstinfo %s %s", id.c_str(), hexs("{\"ok\":false,\"error\":\"helper VST tidak bisa dijalankan\"}").c_str()); return; }
  CloseHandle(pi.hThread);
  auto I = std::make_shared<Inst>(); I->id = id; I->proc = pi.hProcess; I->in = inW; I->out = outR;
  { std::lock_guard<std::mutex> l(g_mx); g_inst[id] = I; }
  std::thread(reader, I).detach();
}
static void request(const std::string& id, char t, char want, const std::string& rid, const std::string& payload) {
  auto I = get(id); if (!I || !I->alive) { emit("vstfail %s", rid.c_str()); return; }
  { std::lock_guard<std::mutex> l(I->rmx); I->replies.push_back({ want, rid }); }
  wr(*I, t, payload.data(), payload.size());
}

// efek "vst" di rak mesin: blok 256 → helper, hasil diambil L blok kemudian; suara kering ikut ditunda (Mix tanpa "comb")
struct VstFx : amix::fx::Fx {
  std::string inst; float mix = 1; int L = 4; const int Lmax = 12;
  float acc[2][B] = {}; int accN = 0; uint32_t seq = 0; long long T = 0; int streak = 0; bool warm = false;
  std::map<uint32_t, std::vector<float>> dry; std::shared_ptr<Inst> I;
  void set(const std::map<std::string, std::string>& p) override {
    const std::string i2 = amix::fx::str(p, "inst", ""); if (i2 != inst) { inst = i2; I.reset(); }
    mix = std::max(0.f, std::min(1.f, amix::fx::num(p, "m", 1))); L = std::max(2, std::min(Lmax, (int)amix::fx::num(p, "L", (float)L)));
  }
  long long curK = -1; std::vector<float> curDry, curWet; bool haveDry = false, haveWet = false;
  void fetch(uint32_t k) {
    if (!haveDry) { auto d = dry.find(k); if (d != dry.end()) { curDry = std::move(d->second); dry.erase(d); haveDry = true; } }
    if (!haveWet && I) { std::lock_guard<std::mutex> l(I->amx); auto w = I->wet.find(k); if (w != I->wet.end() && w->second.size() >= 2 * B) { curWet = std::move(w->second); I->wet.erase(w); haveWet = true; } }
  }
  void run(float* b, int n) override {
    if (!I || !I->alive) I = get(inst);
    for (int s = 0; s < n; s++) {
      const float il = b[s * 2], ir = b[s * 2 + 1];
      const long long P = T - (long long)B * L; float ol = 0, orr = 0;
      if (P >= 0) {
        const uint32_t k = (uint32_t)(P / B); const int off = (int)(P % B);
        if ((long long)k != curK) { // blok keluaran baru
          if (curK >= 0 && haveDry && !haveWet && I && warm) { I->under++; if (++streak >= 2 && L < Lmax) { L++; streak = 0; } } // blok sebelumnya terlambat
          else if (haveWet) streak = 0;
          curK = k; haveDry = haveWet = false; fetch(k);
        } else if (!haveWet && (off & 63) == 0) fetch(k); // hasil plugin bisa tiba di tengah blok
        if (haveDry) {
          const float dl = curDry[off], dr = curDry[B + off];
          if (haveWet) { ol = curWet[off] * mix + dl * (1 - mix); orr = curWet[B + off] * mix + dr * (1 - mix); } else { ol = dl; orr = dr; }
        }
      }
      b[s * 2] = ol; b[s * 2 + 1] = orr;
      acc[0][accN] = il; acc[1][accN] = ir; T++;
      if (++accN == B) {
        std::vector<float> blk(2 * B); std::copy(acc[0], acc[0] + B, blk.begin()); std::copy(acc[1], acc[1] + B, blk.begin() + B);
        if (I && I->alive && I->ok) {
          if (I->inflight > 12) I->dropped++;
          else { std::vector<uint8_t> pay(12 + blk.size() * 4); const uint32_t nn = B, ch = 2; memcpy(pay.data(), &seq, 4); memcpy(pay.data() + 4, &nn, 4); memcpy(pay.data() + 8, &ch, 4); memcpy(pay.data() + 12, blk.data(), blk.size() * 4);
            I->inflight++; wr(*I, 'P', pay.data(), pay.size()); warm = true; }
        }
        dry[seq] = std::move(blk); while (dry.size() > 64) dry.erase(dry.begin());
        seq++; accN = 0;
      }
    }
  }
  int latency() override { return B * L; }
};
}  // namespace kvst

static unsigned char hexNib(char c) { return (unsigned char)(c >= 'a' ? c - 'a' + 10 : c >= 'A' ? c - 'A' + 10 : c - '0'); }
static bool vstCommand(const std::string& c, std::istringstream& is) {
  if (c == "vstnew") { std::string id, exe, pth, fmt, title; is >> id >> exe >> pth >> fmt >> title; if (!id.empty()) kvst::start(id, widen(unhex(exe)), widen(unhex(pth)), widen(fmt == "-" ? "" : fmt), widen(unhex(title))); return true; }
  if (c == "vstdel") { std::string id; is >> id; kvst::stop(id); return true; }
  if (c == "vsted") { std::string id; int m = 2; is >> id >> m; auto I = kvst::get(id); if (I) { uint8_t b = (uint8_t)m; kvst::wr(*I, 'E', &b, 1); } return true; }
  if (c == "vstbyp") { std::string id; int on = 0; is >> id >> on; auto I = kvst::get(id); if (I) { uint8_t b = (uint8_t)(on ? 1 : 0); kvst::wr(*I, 'B', &b, 1); } return true; }
  if (c == "vstpar") { std::string id; uint32_t pid = 0; double v = 0; is >> id >> pid >> v; auto I = kvst::get(id); if (I) { uint8_t b[12]; memcpy(b, &pid, 4); memcpy(b + 4, &v, 8); kvst::wr(*I, 'V', b, 12); } return true; }
  if (c == "vstget") { std::string id, rid; is >> id >> rid; kvst::request(id, 'G', 'S', rid, ""); return true; }
  if (c == "vstplist") { std::string id, rid; is >> id >> rid; kvst::request(id, 'p', 'p', rid, ""); return true; }
  if (c == "vstld") { std::string id, hx; is >> id >> hx; auto I = kvst::get(id); if (I) for (size_t i = 0; i + 1 < hx.size(); i += 2) I->ldBuf += (char)((hexNib(hx[i]) << 4) | hexNib(hx[i + 1])); return true; }
  if (c == "vstldend") { std::string id, rid; is >> id >> rid; auto I = kvst::get(id); if (!I) { emit("vstfail %s", rid.c_str()); return true; } std::string st; st.swap(I->ldBuf); kvst::request(id, 'L', 'K', rid, st); return true; }
  return false;
}
static void vstInit() { amix::fx::extFactory() = [](const std::string& t) -> std::unique_ptr<amix::fx::Fx> { if (t == "vst") return std::make_unique<kvst::VstFx>(); return nullptr; }; }
