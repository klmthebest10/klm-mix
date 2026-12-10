// KLM Native — rak efek audio di mesin (Tahap 1 selesai: efek per input & Master tidak lagi diproses tampilan).
// Port C++ dari efek bawaan audiofx.js (Web Audio + AudioWorklet): EQ 5-band, Filter, Penghilang Dengung, Kompresor,
// Limiter, Noise Gate, Peredam Bising (expander & spektral), De-esser, AGC, Reverb (IR sintetis & file impulse response,
// konvolusi FFT terpartisi), Delay, Chorus, Flanger, Tremolo/Auto-pan, Saturasi, Pitch Shift, Stereo Width, Gain/Phase.
// Rumus filter, kompresor (termasuk makeup otomatis) dan normalisasi IR mengikuti spesifikasi Web Audio supaya hasilnya
// setara dengan versi tampilan. Portabel (tanpa Windows) — diuji di Linux dengan tools/amix-test.cpp.
#pragma once
#include <algorithm>
#include <atomic>
#include <cmath>
#include <complex>
#include <functional>
#include <cstdint>
#include <cstdlib>
#include <map>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <vector>

namespace amix {
namespace fx {
constexpr int SR = 48000;
constexpr double PI_D = 3.14159265358979323846;
inline float dbg(float db) { return std::pow(10.f, db / 20.f); }
inline float gdb(float g) { return 20.f * std::log10(std::max(g, 1e-9f)); }
inline float num(const std::map<std::string, std::string>& p, const char* k, float d) { auto it = p.find(k); return it == p.end() || it->second.empty() ? d : (float)std::atof(it->second.c_str()); }
inline std::string str(const std::map<std::string, std::string>& p, const char* k, const char* d) { auto it = p.find(k); return it == p.end() ? d : it->second; }

// ---------- biquad (rumus spesifikasi Web Audio BiquadFilterNode; Q lowpass/highpass dalam dB) ----------
enum BqType { LP, HP, BP, NOTCH, AP, PEAK, LSHELF, HSHELF };
struct Biquad {
  BqType t = AP; float f = 350, q = 1, g = 0; double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0; double z[2][2] = {};
  bool ident = false;
  void set(BqType tt, float ff, float qq, float gg = 0) {
    t = tt; f = std::max(1.f, std::min(ff, SR / 2.f - 1)); q = qq; g = gg;
    const double w0 = 2 * PI_D * f / SR, cw = std::cos(w0), sw = std::sin(w0), A = std::pow(10.0, g / 40.0);
    const double aQ = sw / (2 * std::max(1e-4, (double)q)), aQdb = sw / (2 * std::pow(10.0, q / 20.0)), aS = sw / 2 * std::sqrt(2.0), sA = 2 * std::sqrt(A) * aS;
    double B0 = 1, B1 = 0, B2 = 0, A0 = 1, A1 = 0, A2 = 0;
    switch (t) {
      case LP: B0 = (1 - cw) / 2; B1 = 1 - cw; B2 = (1 - cw) / 2; A0 = 1 + aQdb; A1 = -2 * cw; A2 = 1 - aQdb; break;
      case HP: B0 = (1 + cw) / 2; B1 = -(1 + cw); B2 = (1 + cw) / 2; A0 = 1 + aQdb; A1 = -2 * cw; A2 = 1 - aQdb; break;
      case BP: B0 = aQ; B1 = 0; B2 = -aQ; A0 = 1 + aQ; A1 = -2 * cw; A2 = 1 - aQ; break;
      case NOTCH: B0 = 1; B1 = -2 * cw; B2 = 1; A0 = 1 + aQ; A1 = -2 * cw; A2 = 1 - aQ; break;
      case AP: B0 = 1 - aQ; B1 = -2 * cw; B2 = 1 + aQ; A0 = 1 + aQ; A1 = -2 * cw; A2 = 1 - aQ; break;
      case PEAK: B0 = 1 + aQ * A; B1 = -2 * cw; B2 = 1 - aQ * A; A0 = 1 + aQ / A; A1 = -2 * cw; A2 = 1 - aQ / A; break;
      case LSHELF: B0 = A * ((A + 1) - (A - 1) * cw + sA); B1 = 2 * A * ((A - 1) - (A + 1) * cw); B2 = A * ((A + 1) - (A - 1) * cw - sA);
        A0 = (A + 1) + (A - 1) * cw + sA; A1 = -2 * ((A - 1) + (A + 1) * cw); A2 = (A + 1) + (A - 1) * cw - sA; break;
      case HSHELF: B0 = A * ((A + 1) + (A - 1) * cw + sA); B1 = -2 * A * ((A - 1) + (A + 1) * cw); B2 = A * ((A + 1) + (A - 1) * cw - sA);
        A0 = (A + 1) - (A - 1) * cw + sA; A1 = 2 * ((A - 1) - (A + 1) * cw); A2 = (A + 1) - (A - 1) * cw - sA; break;
    }
    b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = A1 / A0; a2 = A2 / A0;
    ident = (t == PEAK || t == LSHELF || t == HSHELF) && std::fabs(g) < 1e-4f;
  }
  inline float run(int c, float x) {
    const double y = b0 * x + z[c][0]; z[c][0] = b1 * x - a1 * y + z[c][1]; z[c][1] = b2 * x - a2 * y;
    return (float)y;
  }
  void block(float* b, int n) { if (ident) return; for (int i = 0; i < n; i++) { b[i * 2] = run(0, b[i * 2]); b[i * 2 + 1] = run(1, b[i * 2 + 1]); } }
};
inline BqType bqType(const std::string& s) {
  if (s == "lowpass") return LP; if (s == "highpass") return HP; if (s == "bandpass") return BP; if (s == "notch") return NOTCH;
  if (s == "peaking") return PEAK; if (s == "lowshelf") return LSHELF; if (s == "highshelf") return HSHELF; return AP;
}

// nilai parameter yang dihaluskan (setara setTargetAtTime τ 20 ms) — per blok 10 ms
struct Sm { float v = 0, t = 0; bool init = false; void to(float x) { t = x; if (!init) { v = x; init = true; } } bool step(float k = 0.39f) { const float o = v; v += (t - v) * k; if (std::fabs(t - v) < 1e-5f * (1 + std::fabs(t))) v = t; return v != o; } };

struct Fx {
  virtual ~Fx() {}
  virtual void set(const std::map<std::string, std::string>& p) = 0;
  virtual void run(float* b, int n) = 0; // stereo interleaved, n frame
  virtual float meter() { return 0; }   // pengurangan gain (dB, ≤ 0) untuk kompresor/limiter
  virtual int latency() { return 0; }
  virtual void prepare(const std::map<std::string, std::string>&) {} // kerja berat (mis. membangun IR) — di utas perintah, bukan utas audio
};

// ---------- EQ 5-band ----------
struct Eq5 : Fx {
  Biquad lo, m1, m2, m3, hi; Sm s[12]; bool dirty = true;
  void set(const std::map<std::string, std::string>& p) override {
    const float v[12] = { num(p, "lg", 0), num(p, "lf", 100), num(p, "m1g", 0), num(p, "m1f", 400), num(p, "m1q", 1), num(p, "m2g", 0), num(p, "m2f", 2500), num(p, "m2q", 1), num(p, "m3g", 0), num(p, "m3f", 5000), num(p, "hg", 0), num(p, "hf", 10000) };
    for (int i = 0; i < 12; i++) s[i].to(v[i]); dirty = true;
  }
  void run(float* b, int n) override {
    bool ch = dirty; dirty = false; for (auto& x : s) ch |= x.step();
    if (ch) { lo.set(LSHELF, s[1].v, 1, s[0].v); m1.set(PEAK, s[3].v, s[4].v, s[2].v); m2.set(PEAK, s[6].v, s[7].v, s[5].v); m3.set(PEAK, s[9].v, 0.9f, s[8].v); hi.set(HSHELF, s[11].v, 1, s[10].v); }
    lo.block(b, n); m1.block(b, n); m2.block(b, n); m3.block(b, n); hi.block(b, n);
  }
};
// ---------- Filter ----------
struct Filter : Fx {
  Biquad a, b2; BqType t = HP; bool s24 = false; Sm f, q; bool dirty = true;
  void set(const std::map<std::string, std::string>& p) override { t = bqType(str(p, "type", "highpass")); s24 = str(p, "slope", "12") == "24"; f.to(num(p, "freq", 90)); q.to(num(p, "q", 0.7f)); dirty = true; }
  void run(float* b, int n) override {
    const bool ch = f.step() | q.step() | dirty; dirty = false;
    if (ch) { a.set(t, f.v, q.v); b2.set(t, f.v, q.v); }
    a.block(b, n); if (s24) b2.block(b, n);
  }
};
// ---------- Penghilang dengung ----------
struct Hum : Fx {
  Biquad n5[5]; int harm = 4;
  void set(const std::map<std::string, std::string>& p) override {
    const float base = num(p, "base", 50), q = num(p, "q", 25); harm = (int)num(p, "harm", 4);
    for (int i = 0; i < 5; i++) n5[i].set(NOTCH, base * (i + 1), q);
  }
  void run(float* b, int n) override { for (int i = 0; i < std::min(5, harm); i++) n5[i].block(b, n); }
};
// ---------- Kompresor (perilaku DynamicsCompressorNode: knee lunak, makeup otomatis, lookahead 6 ms) ----------
struct Comp {
  float thr = -24, knee = 30, ratio = 12, att = 0.003f, rel = 0.25f;
  static constexpr int LA = SR * 6 / 1000;
  float dl[2][LA] = {}; int w = 0; float envDb = 0, gr = 0, grMin = 0;
  float curve(float x) const { // dB masuk → dB keluar
    const float k = std::max(0.f, knee), r = std::max(1.f, ratio);
    if (k > 0 && 2 * (x - thr) > -k && 2 * (x - thr) < k) { const float d = x - thr + k / 2; return x + (1 / r - 1) * d * d / (2 * k); }
    return x <= thr ? x : thr + (x - thr) / r;
  }
  float makeup() const { const float full = curve(0.f); return std::pow(dbg(-full), 0.6f); }
  void run(float* b, int n, float post = 1) {
    const float aC = std::exp(-1.f / (std::max(0.0005f, att) * SR)), rC = std::exp(-1.f / (std::max(0.01f, rel) * SR)), mk = makeup() * post;
    grMin = 0;
    for (int i = 0; i < n; i++) {
      const float l = b[i * 2], r = b[i * 2 + 1];
      const float x = gdb(std::max(std::fabs(l), std::fabs(r)));
      const float want = std::min(0.f, curve(x) - x); // dB pengurangan
      gr = want < gr ? want + (gr - want) * aC : want + (gr - want) * rC;
      grMin = std::min(grMin, gr);
      const float g = dbg(gr) * mk;
      const float ol = dl[0][w], orr = dl[1][w]; dl[0][w] = l; dl[1][w] = r; w = (w + 1) % LA;
      b[i * 2] = ol * g; b[i * 2 + 1] = orr * g;
    }
  }
};
struct CompFx : Fx {
  Comp c; Sm mk;
  void set(const std::map<std::string, std::string>& p) override { c.thr = num(p, "thr", -20); c.ratio = num(p, "ratio", 4); c.knee = num(p, "knee", 6); c.att = num(p, "attack", 8) / 1000; c.rel = num(p, "release", 180) / 1000; mk.to(dbg(num(p, "makeup", 0))); }
  void run(float* b, int n) override { mk.step(); c.run(b, n, mk.v); }
  float meter() override { return c.grMin; }
  int latency() override { return Comp::LA; }
};
struct LimitFx : Fx {
  Comp c; Sm drive;
  LimitFx() { c.knee = 0; c.ratio = 20; c.att = 0.001f; }
  void set(const std::map<std::string, std::string>& p) override { drive.to(dbg(num(p, "drive", 0))); c.thr = num(p, "ceil", -1); c.rel = num(p, "release", 80) / 1000; }
  void run(float* b, int n) override { drive.step(); for (int i = 0; i < n * 2; i++) b[i] *= drive.v; c.run(b, n); }
  float meter() override { return c.grMin; }
  int latency() override { return Comp::LA; }
};
// ---------- Gate (port klm-gate) ----------
struct Gate {
  float thr = -45, range = -80, ratio = 100, att = 2, hold = 80, rel = 150; float env = 0, gain = 1, holdN = 0;
  void run(float* b, int n) {
    const float aC = std::exp(-1.f / (std::max(0.1f, att) * SR / 1000)), rC = std::exp(-1.f / (std::max(1.f, rel) * SR / 1000));
    const float holdS = hold * SR / 1000, envC = std::exp(-1.f / (0.005f * SR)), r = std::max(1.f, ratio);
    for (int s = 0; s < n; s++) {
      const float pk = std::max(std::fabs(b[s * 2]), std::fabs(b[s * 2 + 1]));
      env = pk > env ? pk : env * envC + pk * (1 - envC);
      const float lv = gdb(env); float tgt;
      if (lv >= thr) { tgt = 1; holdN = holdS; } else if (holdN > 0) { holdN--; tgt = 1; } else tgt = dbg(std::max(range, (lv - thr) * (r - 1)));
      gain = tgt > gain ? tgt + (gain - tgt) * aC : tgt + (gain - tgt) * rC;
      b[s * 2] *= gain; b[s * 2 + 1] *= gain;
    }
  }
};
struct GateFx : Fx {
  Gate g;
  void set(const std::map<std::string, std::string>& p) override { g.thr = num(p, "thr", -45); g.range = num(p, "range", -80); g.att = num(p, "attack", 2); g.hold = num(p, "hold", 80); g.rel = num(p, "release", 150); }
  void run(float* b, int n) override { g.run(b, n); }
};
struct DenoiseFx : Fx { // expander: HPF → LPF → gate (attack 5, hold 120, release 220)
  Biquad h, l; Gate g; Sm hf, lf; bool dirty = true;
  DenoiseFx() { g.att = 5; g.hold = 120; g.rel = 220; }
  void set(const std::map<std::string, std::string>& p) override { g.thr = num(p, "thr", -48); g.ratio = num(p, "ratio", 2.5f); g.range = num(p, "range", -18); hf.to(num(p, "hpf", 80)); lf.to(num(p, "lpf", 15000)); dirty = true; }
  void run(float* b, int n) override { if (hf.step() | lf.step() | dirty) { h.set(HP, hf.v, 1); l.set(LP, lf.v, 1); dirty = false; } h.block(b, n); l.block(b, n); g.run(b, n); }
};
// ---------- De-esser (port klm-deesser) ----------
struct DeEssFx : Fx {
  float freq = 6500, thr = -30, amount = -10, lp[2] = { 0, 0 }, env = 0, gr = 1;
  void set(const std::map<std::string, std::string>& p) override { freq = num(p, "freq", 6500); thr = num(p, "thr", -30); amount = num(p, "amount", -10); }
  void run(float* b, int n) override {
    const float a = std::exp(-2 * (float)PI_D * freq / SR), maxCut = dbg(amount), envC = std::exp(-1.f / (0.003f * SR)), relC = std::exp(-1.f / (0.06f * SR));
    for (int s = 0; s < n; s++) {
      float hiPk = 0;
      for (int c = 0; c < 2; c++) { const float x = b[s * 2 + c]; lp[c] = x * (1 - a) + lp[c] * a; hiPk = std::max(hiPk, std::fabs(x - lp[c])); }
      env = hiPk > env ? hiPk + (env - hiPk) * envC : hiPk + (env - hiPk) * relC;
      const float over = gdb(env) - thr, tgt = over > 0 ? std::max(maxCut, dbg(-over)) : 1.f;
      gr = tgt < gr ? tgt + (gr - tgt) * 0.5f : tgt + (gr - tgt) * 0.995f;
      for (int c = 0; c < 2; c++) { const float x = b[s * 2 + c], lo = lp[c]; b[s * 2 + c] = lo + (x - lo) * gr; }
    }
  }
};
// ---------- AGC (port klm-agc) ----------
struct AgcFx : Fx {
  float target = -18, maxGain = 18, speed = 1, gate = -55, rms = 1e-4f, gain = 1;
  void set(const std::map<std::string, std::string>& p) override { target = num(p, "target", -18); maxGain = num(p, "maxGain", 15); speed = num(p, "speed", 1); gate = num(p, "gateDb", -55); }
  void run(float* b, int n) override {
    const float sp = std::max(0.1f, speed), rC = std::exp(-1.f / (0.3f * SR)), up = std::exp(-1.f / (2.5f / sp * SR)), dn = std::exp(-1.f / (0.4f / sp * SR)), mg = dbg(maxGain);
    for (int s = 0; s < n; s++) {
      const float e = (b[s * 2] * b[s * 2] + b[s * 2 + 1] * b[s * 2 + 1]) / 2;
      rms = rms * rC + e * (1 - rC);
      const float lv = 10 * std::log10(std::max(rms, 1e-12f));
      float want = lv > gate ? std::min(mg, dbg(target - lv)) : gain; want = std::max(0.05f, want);
      gain = want > gain ? want + (gain - want) * up : want + (gain - want) * dn;
      for (int c = 0; c < 2; c++) { const float v = b[s * 2 + c] * gain; b[s * 2 + c] = std::max(-1.f, std::min(1.f, v)); }
    }
  }
};
// ---------- Pitch shift (port klm-pitch) ----------
struct PitchFx : Fx {
  static constexpr int N = 4096, W = 2048; float buf[2][N] = {}; int w = 0; float ph = 0, semi = 0;
  void set(const std::map<std::string, std::string>& p) override { semi = num(p, "semi", 0); }
  void run(float* b, int n) override {
    const float ratio = std::pow(2.f, semi / 12.f);
    for (int s = 0; s < n; s++) {
      for (int c = 0; c < 2; c++) buf[c][w] = b[s * 2 + c];
      ph = std::fmod(ph + (1 - ratio) + W, (float)W);
      const float d1 = ph, d2 = std::fmod(ph + W / 2.f, (float)W), f1 = std::sin((float)PI_D * d1 / W), f2 = std::sin((float)PI_D * d2 / W);
      for (int c = 0; c < 2; c++) {
        auto rd = [&](float k) { const float x = std::fmod(w - k + N, (float)N); const int x0 = (int)x; const float fr = x - x0; return buf[c][x0] * (1 - fr) + buf[c][(x0 + 1) % N] * fr; };
        b[s * 2 + c] = rd(d1) * f1 * f1 + rd(d2) * f2 * f2;
      }
      w = (w + 1) % N;
    }
  }
};
// ---------- FFT radix-2 ----------
struct FFT {
  int n = 0; std::vector<int> rev; std::vector<std::complex<float>> tw;
  explicit FFT(int N = 1024) : n(N) {
    rev.resize(n); int lg = 0; while ((1 << lg) < n) lg++;
    for (int i = 0; i < n; i++) { int r = 0; for (int b = 0; b < lg; b++) r |= ((i >> b) & 1) << (lg - 1 - b); rev[i] = r; }
    tw.resize(n / 2); for (int i = 0; i < n / 2; i++) tw[i] = std::polar(1.f, (float)(-2 * PI_D * i / n));
  }
  void run(std::complex<float>* a, bool inv) const {
    for (int i = 0; i < n; i++) if (rev[i] > i) std::swap(a[i], a[rev[i]]);
    for (int size = 2; size <= n; size <<= 1) {
      const int half = size >> 1, step = n / size;
      for (int i = 0; i < n; i += size) for (int k = 0; k < half; k++) {
        std::complex<float> t = tw[k * step]; if (inv) t = std::conj(t);
        const std::complex<float> v = a[i + k + half] * t; a[i + k + half] = a[i + k] - v; a[i + k] += v;
      }
    }
  }
};
// ---------- peredam bising spektral (port klm-nsup) ----------
struct NsupFx : Fx {
  static constexpr int N = 1024, H = 256, B = N / 2 + 1;
  FFT fft{ N }; float win[N], norm; float amount = -24, sens = 1.5f;
  struct Ch { float inb[N] = {}, outb[N + H] = {}; int fill = 0; float noise[B], mn[B], tmp[B], ps[B] = {}, prevS[B] = {}; int frames = 0; } ch[2];
  std::vector<std::complex<float>> buf = std::vector<std::complex<float>>(N);
  NsupFx() {
    double s = 0; for (int i = 0; i < N; i++) { win[i] = 0.5f - 0.5f * std::cos(2 * (float)PI_D * i / N); s += win[i] * win[i]; } norm = (float)(H / s);
    for (auto& c : ch) { std::fill(c.noise, c.noise + B, 1e-9f); std::fill(c.mn, c.mn + B, 1e9f); std::fill(c.tmp, c.tmp + B, 1e9f); }
  }
  void set(const std::map<std::string, std::string>& p) override { amount = num(p, "amount", -24); sens = num(p, "sens", 1.5f); }
  void frame(Ch& C, float floor, float sn) {
    for (int i = 0; i < N; i++) buf[i] = { C.inb[i] * win[i], 0.f };
    fft.run(buf.data(), false); C.frames++;
    const bool reset = C.frames % 94 == 0;
    for (int k = 0; k < B; k++) {
      const float p = std::norm(buf[k]);
      C.ps[k] = C.frames < 3 ? p : 0.8f * C.ps[k] + 0.2f * p;
      C.tmp[k] = std::min(C.tmp[k], C.ps[k]); C.mn[k] = std::min(C.mn[k], C.ps[k]);
      if (reset) { C.mn[k] = std::min(C.tmp[k], C.ps[k]); C.tmp[k] = C.ps[k]; }
      const float nEst = C.mn[k] * 1.8f;
      C.noise[k] = C.frames < 20 ? std::max(C.noise[k] * 0.9f, nEst) : 0.95f * C.noise[k] + 0.05f * nEst;
      const float den = std::max(1e-12f, C.noise[k] * sn), post = p / den, prio = 0.98f * (C.prevS[k] / den) + 0.02f * std::max(0.f, post - 1);
      float g = prio / (1 + prio); g = std::max(floor, std::min(1.f, g));
      C.prevS[k] = g * g * p; buf[k] *= g; if (k > 0 && k < N / 2) buf[N - k] = std::conj(buf[k]);
    }
    fft.run(buf.data(), true);
    std::copy(C.outb + H, C.outb + N + H, C.outb); std::fill(C.outb + N, C.outb + N + H, 0.f);
    for (int i = 0; i < N; i++) C.outb[i] += buf[i].real() / N * win[i] * norm;
  }
  void run(float* b, int n) override {
    const float floor = dbg(std::min(0.f, amount)), sn = std::max(0.5f, sens);
    for (int c = 0; c < 2; c++) { Ch& C = ch[c];
      for (int s = 0; s < n; s++) {
        C.inb[N - H + C.fill] = b[s * 2 + c]; b[s * 2 + c] = C.outb[C.fill];
        if (++C.fill == H) { C.fill = 0; frame(C, floor, sn); std::copy(C.inb + H, C.inb + N, C.inb); }
      }
    }
  }
  int latency() override { return H; }
};

// ---------- impulse response (file eksternal; didekode mesin, disimpan per nama) ----------
struct IR { int ch = 2; std::vector<float> d[2]; };
inline std::mutex& irMx() { static std::mutex m; return m; }
inline std::map<std::string, std::shared_ptr<IR>>& irStore() { static std::map<std::string, std::shared_ptr<IR>> s; return s; }
inline std::atomic<int>& irVer() { static std::atomic<int> v{ 0 }; return v; }
/** simpan IR (PCM float interleaved, rate berapa pun → 48 kHz linear) */
inline void irPut(const std::string& name, int rate, int ch, const float* pcm, size_t frames) {
  auto ir = std::make_shared<IR>(); ir->ch = std::min(2, std::max(1, ch));
  const double step = (double)rate / SR; const size_t outN = std::min((size_t)(frames / step), (size_t)SR * 12);
  for (int c = 0; c < 2; c++) { ir->d[c].resize(outN);
    for (size_t i = 0; i < outN; i++) { const double x = i * step; const size_t i0 = (size_t)x; const double fr = x - i0; const int cc = std::min(c, ch - 1);
      const float a = pcm[std::min(i0, frames - 1) * ch + cc], b2 = pcm[std::min(i0 + 1, frames - 1) * ch + cc]; ir->d[c][i] = (float)(a + (b2 - a) * fr); } }
  { std::lock_guard<std::mutex> l(irMx()); irStore()[name] = ir; } irVer()++;
}
inline std::shared_ptr<IR> irGet(const std::string& name) { std::lock_guard<std::mutex> l(irMx()); auto it = irStore().find(name); return it == irStore().end() ? nullptr : it->second; }

// ---------- konvolusi FFT terpartisi seragam (overlap-save, partisi 512, latensi 512 sampel) ----------
struct Conv {
  static constexpr int P = 512, N = 1024; FFT fft{ N };
  int parts = 0; std::vector<std::complex<float>> H[2]; // parts × N
  std::vector<std::complex<float>> X[2]; int xi = 0;     // FDL
  float prev[2][P] = {}, inQ[2][P] = {}, outQ[2][P] = {}; int fill = 0;
  std::vector<std::complex<float>> tmp = std::vector<std::complex<float>>(N), acc = std::vector<std::complex<float>>(N);
  void build(const IR& ir, float scale) {
    const size_t L = ir.d[0].size(); parts = (int)std::max<size_t>(1, (L + P - 1) / P);
    for (int c = 0; c < 2; c++) {
      H[c].assign((size_t)parts * N, {}); X[c].assign((size_t)parts * N, {});
      const auto& d = ir.d[std::min(c, ir.ch - 1)];
      for (int k = 0; k < parts; k++) { std::fill(tmp.begin(), tmp.end(), std::complex<float>());
        for (int i = 0; i < P && (size_t)(k * P + i) < L; i++) tmp[i] = d[k * P + i] * scale;
        fft.run(tmp.data(), false); std::copy(tmp.begin(), tmp.end(), H[c].begin() + (size_t)k * N); }
    }
  }
  void process() {
    xi = (xi - 1 + parts) % parts;
    for (int c = 0; c < 2; c++) {
      for (int i = 0; i < P; i++) { tmp[i] = prev[c][i]; tmp[P + i] = inQ[c][i]; prev[c][i] = inQ[c][i]; }
      for (int i = 0; i < N; i++) tmp[i] = { tmp[i].real(), 0.f };
      fft.run(tmp.data(), false); std::copy(tmp.begin(), tmp.end(), X[c].begin() + (size_t)xi * N);
      std::fill(acc.begin(), acc.end(), std::complex<float>());
      for (int k = 0; k < parts; k++) { const std::complex<float>* x = &X[c][(size_t)((xi + k) % parts) * N]; const std::complex<float>* h = &H[c][(size_t)k * N];
        for (int i = 0; i <= N / 2; i++) acc[i] += x[i] * h[i]; }
      for (int i = 1; i < N / 2; i++) acc[N - i] = std::conj(acc[i]);
      fft.run(acc.data(), true);
      for (int i = 0; i < P; i++) outQ[c][i] = acc[P + i].real() / N;
    }
  }
  void run(float* b, int n) {
    for (int s = 0; s < n; s++) {
      for (int c = 0; c < 2; c++) { inQ[c][fill] = b[s * 2 + c]; b[s * 2 + c] = outQ[c][fill]; }
      if (++fill == P) { fill = 0; process(); }
    }
  }
};
// normalisasi IR seperti ConvolverNode (normalize = true)
inline float irScale(const IR& ir) {
  double pw = 0; size_t L = ir.d[0].size(); for (int c = 0; c < ir.ch; c++) for (float v : ir.d[c]) pw += (double)v * v;
  double p = L ? std::sqrt(pw / (ir.ch * (double)L)) : 0; if (!(p >= 0.000125)) p = 0.000125;
  return (float)(1.0 / p * std::pow(10.0, -58 * 0.05) * 44100.0 / SR);
}
struct ReverbFx : Fx {
  Biquad lc, damp; Sm preS, dampS, lcS; bool dirty = true;
  std::vector<float> pd[2]; int pw = 0; std::unique_ptr<Conv> conv;
  std::mutex rmx; std::unique_ptr<Conv> ready; bool readyNull = false; std::string builtKey;
  ReverbFx() { pd[0].assign(SR / 2 + 1, 0.f); pd[1].assign(SR / 2 + 1, 0.f); }
  static std::unique_ptr<Conv> build(const std::string& ir, float decay) {
    IR syn; std::shared_ptr<IR> ext;
    if (ir.rfind("ir:", 0) == 0) { ext = irGet(ir.substr(3)); if (!ext) return nullptr; }
    else {
      float sh0 = 1, sh1 = 2.6f;
      if (ir == "room") { sh0 = 0.8f; sh1 = 3.5f; } else if (ir == "masjid") { sh0 = 1.6f; sh1 = 2.2f; } else if (ir == "plate") { sh0 = 0.9f; sh1 = 1.8f; } else if (ir == "cathedral") { sh0 = 2.4f; sh1 = 1.9f; }
      const size_t len = std::max<size_t>(1, std::min<size_t>((size_t)SR * 20, (size_t)std::lround(SR * std::max(0.05f, decay) * sh0)));
      std::mt19937 rng(12345); std::uniform_real_distribution<float> U(-1.f, 1.f); const float a = std::exp(-2 * (float)PI_D * 9000 / SR);
      for (int c = 0; c < 2; c++) { syn.d[c].resize(len); float lp = 0; for (size_t i = 0; i < len; i++) { const float x = U(rng) * std::pow(1.f - (float)i / len, sh1); lp = x * (1 - a) + lp * a; syn.d[c][i] = lp; } }
    }
    const IR& use = ext ? *ext : syn;
    auto c2 = std::make_unique<Conv>(); c2->build(use, irScale(use)); return c2;
  }
  void prepare(const std::map<std::string, std::string>& p) override {
    const std::string ir = str(p, "ir", "hall"); const float decay = num(p, "decay", 2.2f);
    const std::string key = ir + "|" + std::to_string(decay) + "|" + std::to_string(ir.rfind("ir:", 0) == 0 && irGet(ir.substr(3)) ? 1 : 0);
    if (key == builtKey) return; builtKey = key;
    auto c = build(ir, decay);
    std::lock_guard<std::mutex> l(rmx); readyNull = !c; ready = std::move(c);
  }
  void set(const std::map<std::string, std::string>& p) override { preS.to(num(p, "pre", 20)); dampS.to(num(p, "damp", 7000)); lcS.to(num(p, "lowcut", 150)); dirty = true; }
  void run(float* b, int n) override {
    { std::unique_lock<std::mutex> l(rmx, std::try_to_lock); if (l.owns_lock() && (ready || readyNull)) { conv = std::move(ready); readyNull = false; } }
    if (preS.step() | dampS.step() | lcS.step() | dirty) { lc.set(HP, lcS.v, 1); damp.set(LP, dampS.v, 1); dirty = false; }
    const int dS = std::max(0, std::min(SR / 2, (int)std::lround(preS.v * SR / 1000))); const int L = (int)pd[0].size();
    for (int s = 0; s < n; s++) { for (int c = 0; c < 2; c++) { pd[c][pw] = b[s * 2 + c]; b[s * 2 + c] = pd[c][(pw - dS + L) % L]; } pw = (pw + 1) % L; }
    lc.block(b, n);
    if (conv) conv->run(b, n); else std::fill(b, b + n * 2, 0.f);
    damp.block(b, n);
  }
};
// ---------- Delay / Echo ----------
struct DelayFx : Fx {
  std::vector<float> d[2]; int w = 0; Sm tS, fbS; Biquad tone; Sm toneS; bool pp = false, dirty = true;
  DelayFx() { d[0].assign(SR * 2 + 2, 0.f); d[1].assign(SR * 2 + 2, 0.f); }
  void set(const std::map<std::string, std::string>& p) override { tS.to(num(p, "time", 320)); fbS.to(num(p, "fb", 35) / 100); toneS.to(num(p, "tone", 5000)); pp = str(p, "pp", "0") == "1"; dirty = true; }
  void run(float* b, int n) override {
    if (toneS.step() | dirty) { tone.set(LP, toneS.v, 1); dirty = false; }
    const float t0 = tS.v; tS.step(0.2f); fbS.step(); const int L = (int)d[0].size();
    for (int s = 0; s < n; s++) {
      const float tm = (t0 + (tS.v - t0) * s / n) * SR / 1000; const float rp = w - tm; const int i0 = (int)std::floor(rp); const float fr = rp - i0;
      float y[2];
      for (int c = 0; c < 2; c++) { const auto& dd = d[c]; const float a = dd[(i0 % L + L) % L], bb = dd[((i0 + 1) % L + L) % L]; y[c] = tone.run(c, a + (bb - a) * fr); }
      const float x0 = b[s * 2], x1 = b[s * 2 + 1];
      d[0][w] = x0 + fbS.v * (pp ? y[1] : y[0]); d[1][w] = x1 + fbS.v * (pp ? y[0] : y[1]);
      b[s * 2] = y[0]; b[s * 2 + 1] = y[1]; w = (w + 1) % L;
    }
  }
};
// ---------- Chorus / Flanger ----------
struct ModDelayFx : Fx {
  bool flanger; std::vector<float> d[2]; int w = 0; double ph[2] = { 0, 0 }; float rate, depth, base, fb = 0; long long t = 0;
  explicit ModDelayFx(bool fl) : flanger(fl) { d[0].assign(SR / 10 + 4, 0.f); d[1].assign(SR / 10 + 4, 0.f); rate = fl ? 0.25f : 0.8f; depth = fl ? 1.5f : 3; base = fl ? 3 : 18; }
  void set(const std::map<std::string, std::string>& p) override {
    if (flanger) { rate = num(p, "rate", 0.25f); depth = num(p, "depth", 1.5f); fb = num(p, "fb", 50) / 100; }
    else { rate = num(p, "rate", 0.8f); depth = num(p, "depth", 3); base = num(p, "delay", 18); }
  }
  void run(float* b, int n) override {
    const int L = (int)d[0].size(); const double r2 = flanger ? rate : rate * 1.07;
    for (int s = 0; s < n; s++) {
      for (int c = 0; c < 2; c++) {
        const float lfo = c == 1 && t < SR / 4 ? 0.f : (float)std::sin(ph[c]); // LFO kanan mulai 0,25 dtk kemudian (seperti audiofx.js)
        const float dt = std::max(0.f, (base + depth * lfo) * SR / 1000);
        const float rp = w - dt; const int i0 = (int)std::floor(rp); const float fr = rp - i0;
        const float a = d[c][(i0 % L + L) % L], bb = d[c][((i0 + 1) % L + L) % L], y = a + (bb - a) * fr;
        d[c][w] = b[s * 2 + c] + (flanger ? fb * y : 0.f); b[s * 2 + c] = y;
      }
      w = (w + 1) % L; ph[0] += 2 * PI_D * rate / SR; if (t >= SR / 4) ph[1] += 2 * PI_D * r2 / SR; t++;
    }
    for (double& x : ph) if (x > 2 * PI_D) x = std::fmod(x, 2 * PI_D);
  }
};
// panner stereo (rumus StereoPannerNode untuk masukan stereo)
inline void panStereo(float& l, float& r, float p) {
  p = std::max(-1.f, std::min(1.f, p));
  if (p <= 0) { const float x = (p + 1) * (float)PI_D / 2, gl = std::cos(x), gr = std::sin(x); const float L = l + r * gl, R = r * gr; l = L; r = R; }
  else { const float x = p * (float)PI_D / 2, gl = std::cos(x), gr = std::sin(x); const float L = l * gl, R = r + l * gr; l = L; r = R; }
}
struct TremoloFx : Fx {
  float rate = 4, depth = 0.5f; bool pan = false; double ph = 0;
  void set(const std::map<std::string, std::string>& p) override { rate = num(p, "rate", 4); depth = num(p, "depth", 50) / 100; pan = str(p, "mode", "vol") == "pan"; }
  void run(float* b, int n) override {
    for (int s = 0; s < n; s++) {
      const float sn = (float)std::sin(ph); ph += 2 * PI_D * rate / SR;
      if (!pan) { const float g = 1 - depth / 2 + depth / 2 * sn; b[s * 2] *= g; b[s * 2 + 1] *= g; }
      else panStereo(b[s * 2], b[s * 2 + 1], depth * sn);
    }
    if (ph > 2 * PI_D) ph = std::fmod(ph, 2 * PI_D);
  }
};
struct SaturateFx : Fx {
  float d = 2; Biquad tone; Sm toneS, out; bool dirty = true; float hist[2] = { 0, 0 };
  void set(const std::map<std::string, std::string>& p) override { d = std::max(1.f, dbg(num(p, "drive", 6))); toneS.to(num(p, "tone", 12000)); out.to(dbg(num(p, "out", -3))); dirty = true; }
  void run(float* b, int n) override {
    if (toneS.step() | dirty) { tone.set(LP, toneS.v, 1); dirty = false; } out.step();
    const float td = std::tanh(d);
    auto ws = [&](float x) { x = std::max(-1.f, std::min(1.f, x)); return std::tanh(x * d) / td; };
    for (int s = 0; s < n; s++) for (int c = 0; c < 2; c++) { // 2× oversampling sederhana (rata-rata titik tengah) mengurangi aliasing
      const float x = b[s * 2 + c], m = (x + hist[c]) / 2; hist[c] = x; b[s * 2 + c] = tone.run(c, (ws(m) + ws(x)) / 2) * out.v; }
  }
};
struct WidthFx : Fx {
  Sm w, bal;
  void set(const std::map<std::string, std::string>& p) override { w.to(num(p, "w", 100) / 100); bal.to(num(p, "bal", 0) / 100); }
  void run(float* b, int n) override {
    w.step(); bal.step(); const float a = (1 + w.v) / 2, c = (1 - w.v) / 2;
    for (int s = 0; s < n; s++) { float L = b[s * 2], R = b[s * 2 + 1]; const float l2 = a * L + c * R, r2 = a * R + c * L; L = l2; R = r2; panStereo(L, R, bal.v); b[s * 2] = L; b[s * 2 + 1] = R; }
  }
};
struct GainFx : Fx {
  Sm g;
  void set(const std::map<std::string, std::string>& p) override { g.to(dbg(num(p, "db", 0)) * (str(p, "inv", "0") == "1" ? -1.f : 1.f)); }
  void run(float* b, int n) override { const float g0 = g.v; g.step(); for (int s = 0; s < n; s++) { const float k = g0 + (g.v - g0) * s / n; b[s * 2] *= k; b[s * 2 + 1] *= k; } }
};

// efek bawaan yang dijalankan mesin; selain ini (plugin .js eksternal) tetap di tampilan
inline bool known(const std::string& t) {
  static const char* K[] = { "eq5", "filter", "hum", "comp", "limiter", "gate", "denoise", "nsup", "deesser", "agc", "reverb", "delay", "chorus", "flanger", "tremolo", "saturate", "pitch", "width", "gain" };
  for (auto k : K) if (t == k) return true; return false;
}
inline bool parallel(const std::string& t) { return t == "reverb" || t == "delay" || t == "chorus" || t == "flanger"; }
/** efek dari luar inti (mis. plugin VST yang dijalankan mesin — klm-vst.inl, khusus Windows) */
inline std::function<std::unique_ptr<Fx>(const std::string&)>& extFactory() { static std::function<std::unique_ptr<Fx>(const std::string&)> f; return f; }
inline std::unique_ptr<Fx> make(const std::string& t) {
  if (t == "eq5") return std::make_unique<Eq5>(); if (t == "filter") return std::make_unique<Filter>(); if (t == "hum") return std::make_unique<Hum>();
  if (t == "comp") return std::make_unique<CompFx>(); if (t == "limiter") return std::make_unique<LimitFx>(); if (t == "gate") return std::make_unique<GateFx>();
  if (t == "denoise") return std::make_unique<DenoiseFx>(); if (t == "nsup") return std::make_unique<NsupFx>(); if (t == "deesser") return std::make_unique<DeEssFx>();
  if (t == "agc") return std::make_unique<AgcFx>(); if (t == "reverb") return std::make_unique<ReverbFx>(); if (t == "delay") return std::make_unique<DelayFx>();
  if (t == "chorus") return std::make_unique<ModDelayFx>(false); if (t == "flanger") return std::make_unique<ModDelayFx>(true);
  if (t == "tremolo") return std::make_unique<TremoloFx>(); if (t == "saturate") return std::make_unique<SaturateFx>(); if (t == "pitch") return std::make_unique<PitchFx>();
  if (t == "width") return std::make_unique<WidthFx>(); if (t == "gain") return std::make_unique<GainFx>();
  if (extFactory()) return extFactory()(t);
  return nullptr;
}

// ---------- rak: urutan slot, bypass & mix wet/dry (sama dengan FX.rack di audiofx.js) ----------
struct Slot {
  std::string id, type; std::atomic<bool> on{ true }; std::atomic<float> mix{ 1 }; float wet = -1, dry = -1; std::unique_ptr<Fx> fx;
  std::map<std::string, std::string> par; std::mutex pm; std::map<std::string, std::string> pend; bool hasPend = false;
};
struct Rack {
  std::vector<std::shared_ptr<Slot>> slots; std::mutex mx; std::mutex setMx; std::string lastSpec = "-";
  static void kv(const std::string& s, std::map<std::string, std::string>& out) {
    size_t i = 0; while (i < s.size()) { size_t e = s.find(',', i); if (e == std::string::npos) e = s.size(); const std::string t = s.substr(i, e - i); const size_t q = t.find('=');
      if (q != std::string::npos) out[t.substr(0, q)] = t.substr(q + 1); i = e + 1; }
  }
  /** spec: "-" (kosong) atau slot dipisah ';' — tiap slot "id|tipe|on|mix|k=v,k=v". Slot dengan id & tipe sama dipertahankan
   *  (parameter baru diserahkan ke utas audio) supaya ekor reverb/delay tidak terputus saat menggeser pengaturan efek. */
  void setSpec(const std::string& spec) {
    std::lock_guard<std::mutex> sl(setMx); lastSpec = spec;
    std::map<std::string, std::shared_ptr<Slot>> old;
    { std::lock_guard<std::mutex> l(mx); for (auto& s : slots) old[s->id + "|" + s->type] = s; }
    std::vector<std::shared_ptr<Slot>> next;
    size_t i = 0;
    while (spec != "-" && i < spec.size()) {
      size_t e = spec.find(';', i); if (e == std::string::npos) e = spec.size();
      const std::string t = spec.substr(i, e - i); i = e + 1;
      std::vector<std::string> f; size_t a = 0;
      for (int k = 0; k < 4; k++) { size_t b = t.find('|', a); if (b == std::string::npos) { f.push_back(t.substr(a)); a = t.size(); break; } f.push_back(t.substr(a, b - a)); a = b + 1; }
      if (f.size() < 4) continue; const std::string rest = a < t.size() ? t.substr(a) : "";
      std::map<std::string, std::string> p; kv(rest, p);
      std::shared_ptr<Slot> s; auto it = old.find(f[0] + "|" + f[1]);
      if (it != old.end()) { s = it->second; s->fx->prepare(p); if (p != s->par) { s->par = p; std::lock_guard<std::mutex> l(s->pm); s->pend = p; s->hasPend = true; } }
      else { s = std::make_shared<Slot>(); s->id = f[0]; s->type = f[1]; s->fx = make(f[1]); if (!s->fx) continue; s->fx->prepare(p); s->fx->set(p); s->par = p; }
      s->on = f[2] != "0"; s->mix = std::max(0.f, std::min(1.f, (float)std::atof(f[3].c_str())));
      next.push_back(s);
    }
    std::lock_guard<std::mutex> l(mx); slots = std::move(next);
  }
  /** IR file baru selesai dimuat → reverb yang memakainya dibangun ulang */
  void reprepare() { std::string s; { std::lock_guard<std::mutex> l(setMx); s = lastSpec; } std::vector<std::shared_ptr<Slot>> c; { std::lock_guard<std::mutex> l(mx); c = slots; } for (auto& x : c) x->fx->prepare(x->par); (void)s; }
  bool empty() { std::lock_guard<std::mutex> l(mx); return slots.empty(); }
  void run(float* b, int n) {
    std::vector<std::shared_ptr<Slot>> cur; { std::lock_guard<std::mutex> l(mx); if (slots.empty()) return; cur = slots; }
    float wbuf[2048];
    for (auto& sp : cur) {
      Slot& s = *sp; const bool par = parallel(s.type), on = s.on; const float mix = s.mix;
      if (s.hasPend) { std::map<std::string, std::string> p; { std::lock_guard<std::mutex> l(s.pm); p.swap(s.pend); s.hasPend = false; } s.fx->set(p); }
      const bool self = s.type == "vst"; // plugin VST mencampur sendiri (suara kering ikut ditunda latensi plugin)
      const float wT = on ? (self ? 1.f : mix) : 0.f, dT = on ? (self ? 0.f : par ? 1.f : 1 - mix) : 1.f;
      if (s.wet < 0) { s.wet = wT; s.dry = dT; }
      const float w0 = s.wet, d0 = s.dry; s.wet += (wT - s.wet) * 0.5f; s.dry += (dT - s.dry) * 0.5f;
      if (std::fabs(s.wet - wT) < 1e-4f) s.wet = wT; if (std::fabs(s.dry - dT) < 1e-4f) s.dry = dT;
      if (w0 == 0 && s.wet == 0) { if (d0 != 1 || s.dry != 1) for (int i = 0; i < n; i++) { const float k = d0 + (s.dry - d0) * i / n; b[i * 2] *= k; b[i * 2 + 1] *= k; } continue; } // bypass: tidak diproses
      const int nn = std::min(n, 1024); std::copy(b, b + nn * 2, wbuf); s.fx->run(wbuf, nn);
      for (int i = 0; i < nn; i++) { const float t = (float)i / nn, wg = w0 + (s.wet - w0) * t, dg = d0 + (s.dry - d0) * t;
        b[i * 2] = b[i * 2] * dg + wbuf[i * 2] * wg; b[i * 2 + 1] = b[i * 2 + 1] * dg + wbuf[i * 2 + 1] * wg; }
    }
  }
  /** pengurangan gain efek dinamika: "id=dB×10,…" */
  std::string meters() {
    std::vector<std::shared_ptr<Slot>> cur; { std::lock_guard<std::mutex> l(mx); cur = slots; } std::string o;
    for (auto& s : cur) if (s->type == "comp" || s->type == "limiter") o += (o.empty() ? "" : ",") + s->id + "=" + std::to_string((int)std::lround(s->fx->meter() * 10));
    return o;
  }
};
}  // namespace fx
}  // namespace amix
