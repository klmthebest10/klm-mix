// KLM Native M2 — inti mixer audio native (C++ portabel, tanpa Windows: diuji juga di Linux, lihat tools/amix-test.cpp).
// 48 kHz stereo float, blok 10 ms. Tiap sumber: antrean (resample linear ke 48 kHz) → delay → EQ 3 band → gate →
// kompresor → gain → pan → kirim ke bus (0 = Master, 1..7 = A..G) + kirim reverb. Bus: gain, mute, limiter.
// Tahap 1 mixer native penuh: Master memakai limiter true-peak lookahead 3 ms (sama dengan KLM: plafon & release bisa
// diatur, bisa dimatikan) dan meter loudness BS.1770 / EBU R128 (Momentary, Short-term, Integrated, True Peak).
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>
#include <cstdlib>
#include "klm-amix-fx.h"

namespace amix {

constexpr int RATE = 48000, BLK = 480, NBUS = 8;
constexpr double PI = 3.14159265358979323846;
inline float dbLin(float db) { return db <= -96.f ? 0.f : std::pow(10.f, db / 20.f); }
inline float linDb(float v) { return v <= 1e-6f ? -120.f : 20.f * std::log10(v); }

struct Biquad {
  double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1[2] = { 0, 0 }, z2[2] = { 0, 0 };
  float run(int c, float x) { double y = b0 * x + z1[c]; z1[c] = b1 * x - a1 * y + z2[c]; z2[c] = b2 * x - a2 * y; return (float)y; }
  void set(double nb0, double nb1, double nb2, double na0, double na1, double na2) { b0 = nb0 / na0; b1 = nb1 / na0; b2 = nb2 / na0; a1 = na1 / na0; a2 = na2 / na0; }
  // RBJ cookbook
  void shelf(bool high, double f, double gdb) {
    const double A = std::pow(10.0, gdb / 40.0), w = 2 * PI * f / RATE, c = std::cos(w), s = std::sin(w), al = s / 2 * std::sqrt(2.0), sa = 2 * std::sqrt(A) * al;
    if (!high) set(A * ((A + 1) - (A - 1) * c + sa), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - sa), (A + 1) + (A - 1) * c + sa, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - sa);
    else set(A * ((A + 1) + (A - 1) * c + sa), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - sa), (A + 1) - (A - 1) * c + sa, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - sa);
  }
  void peak(double f, double q, double gdb) {
    const double A = std::pow(10.0, gdb / 40.0), w = 2 * PI * f / RATE, c = std::cos(w), al = std::sin(w) / (2 * q);
    set(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A);
  }
};

struct Src {
  std::string id; std::mutex mx;
  std::deque<float> q; double pos = 0; float last[2] = { 0, 0 }; bool prebuf = true;
  // parameter (ditulis utas perintah, dibaca utas mixer — keduanya di bawah mx)
  bool local = false;  // mic yang ditangkap mesin (ain): PCM tidak dikirim ke KLM (KLM membuka mic sendiri)
  bool remote = false; // diproses KLM (efek/VST): PCM diteruskan ke KLM, tidak dicampur di sini
  bool toKlm = false;  // PCM tetap diteruskan ke KLM walau dicampur di sini (k=1)
  std::shared_ptr<fx::Rack> rack; // rak efek input (afx) — dijalankan pertama, sama dengan urutan strip KLM
  float rv = 0;        // kirim ke reverb bersama (0..1, sesudah fader — seperti panel audio KLM)
  float hp = 0; Biquad hpf; float hpSet = -1; // high-pass (Hz, 0 = mati)
  float gain = 1, pan = 0; bool mute = false, solo = false; unsigned sends = 0; // belum diatur KLM = tidak dikirim ke bus mana pun
  float delayMs = 0; std::vector<float> dl; size_t dlw = 0;
  float eq[3] = { 0, 0, 0 }; bool eqOn = false, eqDirty = true; Biquad bq[3];
  float gateDb = -100, gateG = 1;
  float cThr = 0, cRatio = 1, cAtk = 10, cRel = 120, cMake = 0, cEnv = 0;
  float raw[BLK * 2] = {}; bool rawOk = false; // blok mentah terakhir (sebelum DSP/fader) — untuk rekam ISO / MultiCorder
  float pk[2] = { 0, 0 }; double fedAt = 0; unsigned long long fed = 0, under = 0, drop = 0;

  // PCM s16 (rate, ch) → antrean 48 kHz stereo float. Batas 500 ms (sisa 100 ms bila berlebih).
  void feed(unsigned rate, unsigned ch, const int16_t* p, size_t frames) {
    if (!frames || !ch) return;
    auto at = [&](size_t i, int c) -> float { return p[i * ch + (ch > 1 ? c : 0)] / 32768.f; };
    if (rate == (unsigned)RATE) { for (size_t i = 0; i < frames; i++) { q.push_back(at(i, 0)); q.push_back(at(i, 1)); } }
    else {
      const double step = (double)rate / RATE;
      while (pos < (double)frames) {
        const double ip = std::floor(pos); const size_t i = (size_t)ip; const float fr = (float)(pos - ip);
        const float l0 = i == 0 ? last[0] : at(i - 1, 0), r0 = i == 0 ? last[1] : at(i - 1, 1), l1 = at(i, 0), r1 = at(i, 1);
        q.push_back(l0 + (l1 - l0) * fr); q.push_back(r0 + (r1 - r0) * fr);
        pos += step;
      }
      pos -= (double)frames; last[0] = at(frames - 1, 0); last[1] = at(frames - 1, 1);
    }
    fed += frames;
    if (q.size() > (size_t)RATE) { const size_t keep = RATE / 5; drop += (q.size() - keep) / 2; q.erase(q.begin(), q.begin() + (q.size() - keep)); }
  }
  void setEq() {
    eqOn = eq[0] != 0 || eq[1] != 0 || eq[2] != 0;
    bq[0].shelf(false, 120, eq[0]); bq[1].peak(1200, 0.8, eq[1]); bq[2].shelf(true, 7000, eq[2]); // sama dengan EQ panel audio KLM eqDirty = false;
  }
  // satu blok BLK frame → out (stereo interleaved). false = tidak ada data sama sekali (diam)
  bool pull(float* out) {
    const size_t need = BLK * 2, target = need * 3; // tunda awal 30 ms (penyangga jitter)
    if (prebuf) { if (q.size() < target) { std::fill(out, out + need, 0.f); return false; } prebuf = false; }
    if (q.size() > target * 5) { const size_t ex = q.size() - target * 2; drop += ex / 2; q.erase(q.begin(), q.begin() + (ex & ~(size_t)1)); } // > 150 ms → kembali ke 60 ms
    const size_t n = std::min(need, q.size());
    std::copy(q.begin(), q.begin() + n, out); q.erase(q.begin(), q.begin() + n);
    if (n < need) { std::fill(out + n, out + need, 0.f); under++; prebuf = true; }
    return true;
  }
  void process(float* b) {
    if (rack) rack->run(b, BLK); // rak efek (sebelum trim, seperti strip KLM)
    // delay (sinkron bibir)
    const size_t dn = (size_t)std::max(0.f, std::min(2000.f, delayMs)) * RATE / 1000 * 2;
    if (dn) {
      if (dl.size() != dn) { dl.assign(dn, 0.f); dlw = 0; }
      for (int i = 0; i < BLK * 2; i++) { const float x = b[i]; b[i] = dl[dlw]; dl[dlw] = x; dlw = (dlw + 1) % dn; }
    } else if (!dl.empty()) dl.clear();
    if (eqDirty) setEq();
    if (hp > 0 && hp != hpSet) { const double w = 2 * PI * hp / RATE, c = std::cos(w), al = std::sin(w) / (2 * 0.707); hpf.set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al); hpSet = hp; }
    const float gThr = dbLin(gateDb), aA = std::exp(-1.f / (RATE * std::max(1.f, cAtk) / 1000.f)), aR = std::exp(-1.f / (RATE * std::max(5.f, cRel) / 1000.f));
    const float make = dbLin(cMake), g = mute ? 0.f : gain, pl = std::min(1.f, 1.f - pan), pr = std::min(1.f, 1.f + pan);
    float m0 = 0, m1 = 0;
    for (int i = 0; i < BLK; i++) {
      float l = b[i * 2], r = b[i * 2 + 1];
      if (hp > 0) { l = hpf.run(0, l); r = hpf.run(1, r); }
      if (eqOn) { for (auto& f : bq) { l = f.run(0, l); r = f.run(1, r); } }
      const float lev = std::max(std::fabs(l), std::fabs(r));
      if (gateDb > -96.f) { const float tg = lev >= gThr ? 1.f : 0.f; gateG += (tg - gateG) * (tg > gateG ? 0.02f : 0.0005f); l *= gateG; r *= gateG; }
      if (cRatio > 1.01f) {
        cEnv = lev > cEnv ? aA * cEnv + (1 - aA) * lev : aR * cEnv + (1 - aR) * lev;
        const float over = linDb(cEnv) - cThr; const float gr = over > 0 ? dbLin(-over * (1 - 1 / cRatio)) : 1.f;
        l *= gr * make; r *= gr * make;
      }
      l *= g * pl; r *= g * pr;
      b[i * 2] = l; b[i * 2 + 1] = r; m0 = std::max(m0, std::fabs(l)); m1 = std::max(m1, std::fabs(r));
    }
    pk[0] = std::max(pk[0] * 0.8f, m0); pk[1] = std::max(pk[1] * 0.8f, m1);
  }
};

struct Bus { float gain = 1; bool mute = false, lim = false; float limG = 1, pk[2] = { 0, 0 }; };

// interpolasi 4× (Catmull-Rom) untuk memperkirakan puncak antar-sampel (true peak) — sama dengan loudness.js
inline float tp4(float p0, float p1, float p2, float p3) {
  float m = std::fabs(p2);
  for (int k = 1; k < 4; k++) { const float t = k / 4.f, t2 = t * t, t3 = t2 * t;
    const float v = 0.5f * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    m = std::max(m, std::fabs(v)); }
  return m;
}

// limiter true-peak lookahead 3 ms (port dari klm-tplimit di loudness.js)
struct TpLimiter {
  bool on = true; float ceilDb = -1, relS = 0.15f;
  static constexpr int LA = RATE * 3 / 1000, N = LA + 1;
  float buf[2][N] = {}, pk[N] = {}, hist[2][3] = {}; int w = 0; float g = 1, grMin = 1;
  void run(float* b) {
    const float ceil = dbLin(ceilDb), rel = std::exp(-1.f / (std::max(0.02f, relS) * RATE)), att = 1.f / LA;
    for (int i = 0; i < BLK; i++) {
      const float l = b[i * 2], r = b[i * 2 + 1];
      const float p = std::max(tp4(hist[0][0], hist[0][1], hist[0][2], l), tp4(hist[1][0], hist[1][1], hist[1][2], r));
      for (int c = 0; c < 2; c++) { hist[c][0] = hist[c][1]; hist[c][1] = hist[c][2]; }
      hist[0][2] = l; hist[1][2] = r;
      buf[0][w] = l; buf[1][w] = r; pk[w] = p;
      float mx = 0; for (int k = 0; k < N; k++) mx = std::max(mx, pk[k]);
      const float tgt = mx > ceil ? ceil / mx : 1.f;
      if (tgt < g) g = std::max(tgt, g - att); else g = tgt + (g - tgt) * rel;
      const int ri = (w + 1) % N;
      float ol = buf[0][ri], orr = buf[1][ri];
      if (on) { ol *= g; orr *= g; ol = std::max(-ceil, std::min(ceil, ol)); orr = std::max(-ceil, std::min(ceil, orr)); grMin = std::min(grMin, g); }
      b[i * 2] = ol; b[i * 2 + 1] = orr; w = ri; // mati: tetap tertunda 3 ms → tidak ada lompatan waktu saat dinyalakan/dimatikan
    }
  }
};

// loudness ITU-R BS.1770-4 / EBU R128 (port dari klm-lufs di loudness.js). Integrated memakai histogram 0,1 LU (−70..+10)
// supaya siaran berjam-jam tetap ringan.
struct Loud {
  double s[5], h[5], z[4][4] = {}; double acc = 0; int n = 0; std::deque<double> q;
  static constexpr int HB = 800; double hs[HB] = {}; unsigned hc[HB] = {}; unsigned long long blocks = 0;
  float tp = 0, tpMax = 0, hist[2][3] = {};
  float M = -INFINITY, S = -INFINITY, I = -INFINITY, TP = -INFINITY, TPmax = -INFINITY; double dur = 0; bool fresh = false;
  Loud() {
    const double fs = RATE; double f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    double K = std::tan(PI * f0 / fs), Vh = std::pow(10, G / 20), Vb = std::pow(Vh, 0.4996667741545416), a0 = 1 + K / Q + K * K;
    s[0] = (Vh + Vb * K / Q + K * K) / a0; s[1] = 2 * (K * K - Vh) / a0; s[2] = (Vh - Vb * K / Q + K * K) / a0; s[3] = 2 * (K * K - 1) / a0; s[4] = (1 - K / Q + K * K) / a0;
    f0 = 38.13547087602444; Q = 0.5003270373238773; K = std::tan(PI * f0 / fs); a0 = 1 + K / Q + K * K;
    h[0] = 1; h[1] = -2; h[2] = 1; h[3] = 2 * (K * K - 1) / a0; h[4] = (1 - K / Q + K * K) / a0;
  }
  static double bq(const double* c, double* zz, double x) { const double y = c[0] * x + c[1] * zz[0] + c[2] * zz[1] - c[3] * zz[2] - c[4] * zz[3]; zz[1] = zz[0]; zz[0] = x; zz[3] = zz[2]; zz[2] = y; return y; }
  static double ld(double v) { return v > 0 ? -0.691 + 10 * std::log10(v) : -INFINITY; }
  void reset() { std::fill(hs, hs + HB, 0.0); std::fill(hc, hc + HB, 0u); blocks = 0; tpMax = 0; I = -INFINITY; TPmax = -INFINITY; dur = 0; }
  void run(const float* b) {
    for (int i = 0; i < BLK; i++) {
      const float l = b[i * 2], r = b[i * 2 + 1];
      const double kl = bq(h, z[1], bq(s, z[0], l)), kr = bq(h, z[3], bq(s, z[2], r));
      acc += kl * kl + kr * kr;
      const float p = std::max(tp4(hist[0][0], hist[0][1], hist[0][2], l), tp4(hist[1][0], hist[1][1], hist[1][2], r));
      for (int c = 0; c < 2; c++) { hist[c][0] = hist[c][1]; hist[c][1] = hist[c][2]; }
      hist[0][2] = l; hist[1][2] = r; tp = std::max(tp, p);
      if (++n >= RATE / 10) {
        q.push_back(acc / n); if (q.size() > 30) q.pop_front(); acc = 0; n = 0;
        auto avg = [&](size_t k) { double t = 0; size_t c = 0; for (size_t j = q.size() > k ? q.size() - k : 0; j < q.size(); j++) { t += q[j]; c++; } return c ? t / c : 0.0; };
        const double m = avg(4), st = avg(30);
        if (q.size() >= 4) { const double L = ld(m); if (L > -70) { int bi = (int)((L + 70) * 10); bi = std::max(0, std::min(HB - 1, bi)); hs[bi] += m; hc[bi]++; } blocks++; }
        tpMax = std::max(tpMax, tp);
        double s1 = 0; unsigned long long c1 = 0; for (int k = 0; k < HB; k++) { s1 += hs[k]; c1 += hc[k]; }
        double Iv = -INFINITY;
        if (c1) { const double relL = ld(s1 / c1) - 10; double s2 = 0; unsigned long long c2 = 0;
          for (int k = 0; k < HB; k++) if (hc[k] && ld(hs[k] / hc[k]) > relL) { s2 += hs[k]; c2 += hc[k]; }
          if (c2) Iv = ld(s2 / c2); }
        M = (float)ld(m); S = (float)ld(st); I = (float)Iv; TP = tp > 0 ? 20 * std::log10(tp) : -INFINITY; TPmax = tpMax > 0 ? 20 * std::log10(tpMax) : -INFINITY;
        dur = blocks / 10.0; tp = 0; fresh = true;
      }
    }
  }
};

// reverb bersama (Freeverb: 8 comb + 4 allpass per kanal) — pengganti ConvolverNode "reverb bersama" panel audio KLM
struct Reverb {
  struct Comb { std::vector<float> b; size_t i = 0; float st = 0; float run(float x, float fb, float d1) { const float o = b[i]; st = o * (1 - d1) + st * d1; b[i] = x + st * fb; if (++i >= b.size()) i = 0; return o; } };
  struct Ap { std::vector<float> b; size_t i = 0; float run(float x) { const float o = b[i]; const float y = -x + o; b[i] = x + o * 0.5f; if (++i >= b.size()) i = 0; return y; } };
  Comb c[2][8]; Ap a[2][4];
  Reverb() {
    const int cl[8] = { 1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617 }, al[4] = { 556, 441, 341, 225 };
    for (int ch = 0; ch < 2; ch++) {
      for (int k = 0; k < 8; k++) c[ch][k].b.assign((size_t)((cl[k] + ch * 23) * RATE / 44100), 0.f);
      for (int k = 0; k < 4; k++) a[ch][k].b.assign((size_t)((al[k] + ch * 23) * RATE / 44100), 0.f);
    }
  }
  // in: masukan stereo (sudah dikalikan level kirim); out += keluaran basah
  void run(const float* in, float* out, float wet) {
    const float fb = 0.84f * 0.28f + 0.7f, d1 = 0.2f;
    for (int i = 0; i < BLK; i++) {
      const float x = (in[i * 2] + in[i * 2 + 1]) * 0.015f;
      for (int ch = 0; ch < 2; ch++) {
        float y = 0; for (auto& cc : c[ch]) y += cc.run(x, fb, d1);
        for (auto& aa : a[ch]) y = aa.run(y);
        out[i * 2 + ch] += y * wet * 1.75f; // ±0 dB untuk derau (setara ConvolverNode ternormalisasi)
      }
    }
  }
};

struct Mixer {
  std::mutex mx; std::map<std::string, std::shared_ptr<Src>> srcs; Bus bus[NBUS];
  float out[NBUS + 1][BLK * 2]; // [NBUS] = monitor (Master, atau jumlah sumber solo)
  float nat[BLK * 2];             // jumlah sumber yang suaranya TIDAK ada di KLM (bukan mic mesin, bukan HP proses kamera "H…",
                                  // bukan sumber KLM "_…", bukan sumber ber-efek) ke Master — untuk mix-minus tamu KLM Call
  // mix-minus per tamu (amm2): jumlah semua sumber ke Master dikurangi suara tamu itu sendiri — dihitung di mesin,
  // dikirim langsung ke proses kamera (tamu KLM Call tidak mendengar dirinya sendiri, tanpa lewat tampilan)
  std::mutex mmMx; std::vector<std::string> mmIds; std::map<std::string, std::vector<float>> mmOut;
  fx::Rack mrack; // rak efek Master (sesudah fader Master, sebelum limiter — sama dengan KLM)
  TpLimiter mlim; Loud loud; Reverb rvb; float rvRet = 0.9f; int rvTail = 0;
  Mixer() { bus[0].lim = true; }
  std::shared_ptr<Src> get(const std::string& id, bool make) {
    std::lock_guard<std::mutex> l(mx); auto it = srcs.find(id);
    if (it != srcs.end()) return it->second;
    if (!make) return nullptr;
    auto s = std::make_shared<Src>(); s->id = id; srcs[id] = s; return s;
  }
  void del(const std::string& id) { std::lock_guard<std::mutex> l(mx); srcs.erase(id); }
  /** rak efek input (id sumber) atau Master ("#0") */
  void setFx(const std::string& id, const std::string& spec) {
    if (id == "#0" || id == "_master") { mrack.setSpec(spec); return; }
    auto s = get(id, true); std::shared_ptr<fx::Rack> r;
    { std::lock_guard<std::mutex> l(s->mx); if (!s->rack) s->rack = std::make_shared<fx::Rack>(); r = s->rack; }
    r->setSpec(spec);
  }
  void fxReprepare() {
    mrack.reprepare(); std::vector<std::shared_ptr<Src>> list; { std::lock_guard<std::mutex> l(mx); for (auto& kv : srcs) list.push_back(kv.second); }
    for (auto& s : list) { std::shared_ptr<fx::Rack> r; { std::lock_guard<std::mutex> l(s->mx); r = s->rack; } if (r) r->reprepare(); }
  }
  /** pengurangan gain kompresor/limiter rak: "#0:id=-35,id=..;sumber:id=.." */
  std::string fxMeters() {
    std::string o; const std::string m0 = mrack.meters(); if (!m0.empty()) o += "#0:" + m0;
    std::vector<std::shared_ptr<Src>> list; { std::lock_guard<std::mutex> l(mx); for (auto& kv : srcs) list.push_back(kv.second); }
    for (auto& s : list) { std::shared_ptr<fx::Rack> r; { std::lock_guard<std::mutex> l(s->mx); r = s->rack; } if (!r) continue; const std::string m = r->meters(); if (!m.empty()) o += (o.empty() ? "" : ";") + s->id + ":" + m; }
    return o;
  }
  // satu blok 10 ms ke out[bus]
  void block() {
    for (auto& b : out) std::fill(b, b + BLK * 2, 0.f);
    std::fill(nat, nat + BLK * 2, 0.f); float solo2[BLK * 2]; std::fill(solo2, solo2 + BLK * 2, 0.f);
    float rvIn[BLK * 2]; std::fill(rvIn, rvIn + BLK * 2, 0.f); bool rvAny = false;
    std::vector<std::shared_ptr<Src>> list; { std::lock_guard<std::mutex> l(mx); for (auto& kv : srcs) list.push_back(kv.second); }
    bool solo = false; for (auto& s : list) { std::lock_guard<std::mutex> l(s->mx); solo = solo || s->solo; }
    float tmp[BLK * 2];
    std::vector<std::string> mmWant; { std::lock_guard<std::mutex> l(mmMx); mmWant = mmIds; }
    std::vector<float> mmAll(mmWant.empty() ? 0 : BLK * 2, 0.f); std::map<std::string, std::vector<float>> mmOwn;
    for (auto& s : list) {
      std::lock_guard<std::mutex> l(s->mx);
      const bool any = s->pull(tmp);
      std::copy(tmp, tmp + BLK * 2, s->raw); s->rawOk = any;
      s->process(tmp);
      if (!any || s->remote) continue;
      for (int b = 0; b < NBUS; b++) if (s->sends & (1u << b)) { float* o = out[b]; for (int i = 0; i < BLK * 2; i++) o[i] += tmp[i]; }
      if ((s->sends & 1u) && !s->id.empty() && s->id[0] != '_' && s->id[0] != 'H' && !s->local && !s->toKlm) for (int i = 0; i < BLK * 2; i++) nat[i] += tmp[i];
      if (s->rv > 0.0005f) { rvAny = true; for (int i = 0; i < BLK * 2; i++) rvIn[i] += tmp[i] * s->rv; }
      if (s->solo) for (int i = 0; i < BLK * 2; i++) solo2[i] += tmp[i]; // solo = hanya di monitor (seperti vMix), siaran tidak berubah
      if (!mmWant.empty() && (s->sends & 1u)) { for (int i = 0; i < BLK * 2; i++) mmAll[i] += tmp[i]; if (std::find(mmWant.begin(), mmWant.end(), s->id) != mmWant.end()) mmOwn[s->id].assign(tmp, tmp + BLK * 2); }
    }
    if (!mmWant.empty()) {
      std::map<std::string, std::vector<float>> o2;
      for (auto& id : mmWant) { std::vector<float> v = mmAll; auto it = mmOwn.find(id); if (it != mmOwn.end()) for (int i = 0; i < BLK * 2; i++) v[i] -= it->second[i]; o2[id] = std::move(v); }
      std::lock_guard<std::mutex> l(mmMx); mmOut = std::move(o2);
    } else { std::lock_guard<std::mutex> l(mmMx); mmOut.clear(); }
    rvb.run(rvIn, out[0], rvAny || rvTail > 0 ? rvRet : 0.f); rvTail = rvAny ? 400 : std::max(0, rvTail - 1); // ekor reverb ±4 dtk sesudah kiriman berhenti
    for (int b = 0; b < NBUS; b++) {
      Bus& B = bus[b]; float* o = out[b]; const float g = B.mute ? 0.f : B.gain; float m0 = 0, m1 = 0;
      if (b == 0) { // Master: gain → limiter true-peak → mute (urutan sama dengan KLM) → meter & loudness
        const float gg = B.gain; for (int i = 0; i < BLK * 2; i++) o[i] *= gg;
        mrack.run(o, BLK);
        mlim.on = B.lim; mlim.run(o);
        if (B.mute) std::fill(o, o + BLK * 2, 0.f);
        for (int i = 0; i < BLK; i++) { m0 = std::max(m0, std::fabs(o[i * 2])); m1 = std::max(m1, std::fabs(o[i * 2 + 1])); }
        loud.run(o);
        B.pk[0] = std::max(B.pk[0] * 0.8f, m0); B.pk[1] = std::max(B.pk[1] * 0.8f, m1);
        continue;
      }
      const bool lim = B.lim; const float ceil = 0.891f; // −1 dBFS
      for (int i = 0; i < BLK; i++) {
        float l = o[i * 2] * g, r = o[i * 2 + 1] * g;
        if (lim) { const float pk = std::max(std::fabs(l), std::fabs(r)) * B.limG; if (pk > ceil) B.limG *= ceil / pk; else B.limG = std::min(1.f, B.limG * 1.0002f); l *= B.limG; r *= B.limG; }
        o[i * 2] = l; o[i * 2 + 1] = r; m0 = std::max(m0, std::fabs(l)); m1 = std::max(m1, std::fabs(r));
      }
      B.pk[0] = std::max(B.pk[0] * 0.8f, m0); B.pk[1] = std::max(B.pk[1] * 0.8f, m1);
    }
    std::copy(solo ? solo2 : out[0], (solo ? solo2 : out[0]) + BLK * 2, out[NBUS]);
  }
  // "k=v,k=v" → parameter sumber. Kunci: g (dB) m (0/1) p (−1..1) d (ms) s (bitmask bus) solo eql eqm eqh (dB)
  // gt (ambang gate dB, ≤ −96 = mati) ct (ambang kompresor dB) cr (rasio) ca cl (ms) cm (makeup dB)
  static void setSrc(Src& s, const std::string& kv) {
    size_t i = 0;
    while (i < kv.size()) {
      size_t e = kv.find(',', i); if (e == std::string::npos) e = kv.size();
      const std::string t = kv.substr(i, e - i); const size_t q = t.find('=');
      if (q != std::string::npos) {
        const std::string k = t.substr(0, q); const float v = (float)std::atof(t.c_str() + q + 1);
        if (k == "g") s.gain = dbLin(v); else if (k == "m") s.mute = v != 0; else if (k == "p") s.pan = std::max(-1.f, std::min(1.f, v));
        else if (k == "d") s.delayMs = v; else if (k == "r") s.remote = v != 0; else if (k == "k") s.toKlm = v != 0; else if (k == "rv") s.rv = std::max(0.f, std::min(1.f, v)); else if (k == "hp") s.hp = std::max(0.f, std::min(1000.f, v)); else if (k == "s") s.sends = (unsigned)v & 0xFF; else if (k == "solo") s.solo = v != 0;
        else if (k == "eql") { s.eq[0] = v; s.eqDirty = true; } else if (k == "eqm") { s.eq[1] = v; s.eqDirty = true; } else if (k == "eqh") { s.eq[2] = v; s.eqDirty = true; }
        else if (k == "gt") s.gateDb = v; else if (k == "ct") s.cThr = v; else if (k == "cr") s.cRatio = std::max(1.f, v);
        else if (k == "ca") s.cAtk = v; else if (k == "cl") s.cRel = v; else if (k == "cm") s.cMake = v;
      }
      i = e + 1;
    }
  }
  // bus: g (dB) m (0/1) lim (0/1). Master juga: lc (plafon limiter dBTP) lr (release ms) — lihat setMaster
  void setMaster(const std::string& kv) {
    setBus(bus[0], kv);
    size_t i = 0;
    while (i < kv.size()) {
      size_t e = kv.find(',', i); if (e == std::string::npos) e = kv.size();
      const std::string t = kv.substr(i, e - i); const size_t q = t.find('=');
      if (q != std::string::npos) { const std::string k = t.substr(0, q); const float v = (float)std::atof(t.c_str() + q + 1);
        if (k == "lc") mlim.ceilDb = std::max(-12.f, std::min(0.f, v)); else if (k == "lr") mlim.relS = std::max(20.f, std::min(1500.f, v)) / 1000.f; }
      i = e + 1;
    }
  }
  static void setBus(Bus& b, const std::string& kv) {
    size_t i = 0;
    while (i < kv.size()) {
      size_t e = kv.find(',', i); if (e == std::string::npos) e = kv.size();
      const std::string t = kv.substr(i, e - i); const size_t q = t.find('=');
      if (q != std::string::npos) { const std::string k = t.substr(0, q); const float v = (float)std::atof(t.c_str() + q + 1);
        if (k == "g") b.gain = dbLin(v); else if (k == "m") b.mute = v != 0; else if (k == "lim") b.lim = v != 0; }
      i = e + 1;
    }
  }
};

} // namespace amix
