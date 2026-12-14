// KLM Native M2 — inti mixer audio native (C++ portabel, tanpa Windows: diuji juga di Linux).
// 48 kHz stereo float, blok 10 ms. Tiap sumber: antrean (resample linear ke 48 kHz) → delay → EQ 3 band → gate →
// kompresor → gain → pan → kirim ke bus (0 = Master, 1..7 = A..G). Bus: gain, mute, limiter (Master selalu).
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
  size_t tgtB = 4; unsigned okN = 0; double rpos = 0, lvl = 0; // penyangga jitter (blok 10 ms) + posisi baca pecahan (koreksi jam)
  // parameter (ditulis utas perintah, dibaca utas mixer — keduanya di bawah mx)
  bool local = false;  // mic yang ditangkap mesin (ain): PCM tidak dikirim ke KLM (KLM membuka mic sendiri)
  bool remote = false; // diproses KLM (efek/VST): PCM diteruskan ke KLM, tidak dicampur di sini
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
    // bus dari tampilan KLM (_klmM/A/B) dikirim dengan ruang kepala −6 dB (tidak terpotong keras di 16-bit) → dikembalikan di sini;
    // puncak di atas 0 dBFS lalu ditangani limiter Master yang halus, bukan pecah
    const float sc = (id.compare(0, 4, "_klm") == 0 ? 2.f : 1.f) / 32768.f;
    auto at = [&](size_t i, int c) -> float { return p[i * ch + (ch > 1 ? c : 0)] * sc; };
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
    // Penyangga jitter 40 ms (naik 20 ms tiap kali kehabisan data, maks 200 ms; turun lagi setelah 60 dtk lancar) +
    // KOREKSI JAM: jam sumber (tampilan KLM, kartu suara mic, HP) tidak pernah persis sama dengan jam mixer. Dulu selisihnya
    // membuat antrean pelan-pelan habis (→ celah sunyi + menunggu penyangga penuh lagi) atau menumpuk (→ dibuang mendadak):
    // suara putus-putus / loncat. Kini kecepatan baca disesuaikan halus (maks ±0,3 %, tak terdengar) supaya antrean tetap di
    // target — tanpa celah dan tanpa membuang data.
    const size_t need = BLK * 2, tgtF = (size_t)BLK * tgtB;
    size_t avail = q.size() / 2;
    if (prebuf) { if (avail < tgtF) { std::fill(out, out + need, 0.f); return false; } prebuf = false; lvl = (double)avail; rpos = 0; }
    if (avail > tgtF * 4 + RATE / 4) { const size_t ex = avail - tgtF; drop += ex; q.erase(q.begin(), q.begin() + ex * 2); avail = tgtF; lvl = (double)avail; } // lonjakan besar saja
    lvl += ((double)avail - lvl) * 0.02; // rata-rata ±0,5 dtk
    const double ratio = 1.0 + std::max(-0.003, std::min(0.003, (lvl - (double)tgtF) / (RATE * 8.0)));
    if ((double)avail < rpos + BLK * ratio + 2) { // kehabisan data: pudarkan sisa, tunggu penyangga (sedikit lebih besar)
      const size_t n = std::min(need, q.size() & ~(size_t)1);
      std::copy(q.begin(), q.begin() + n, out);
      for (size_t k = 0; k < n; k += 2) { const float g = 1.f - (float)k / (float)std::max<size_t>(n, 2); out[k] *= g; out[k + 1] *= g; }
      std::fill(out + n, out + need, 0.f); q.erase(q.begin(), q.begin() + n);
      under++; prebuf = true; okN = 0; tgtB = std::min<size_t>(20, tgtB + 2);
      return true;
    }
    for (int k = 0; k < BLK; k++) {
      const size_t i = (size_t)rpos; const float fr = (float)(rpos - (double)i);
      const float l0 = q[i * 2], r0 = q[i * 2 + 1], l1 = q[i * 2 + 2], r1 = q[i * 2 + 3];
      out[k * 2] = l0 + (l1 - l0) * fr; out[k * 2 + 1] = r0 + (r1 - r0) * fr;
      rpos += ratio;
    }
    const size_t used = (size_t)rpos; q.erase(q.begin(), q.begin() + used * 2); rpos -= (double)used;
    if (++okN >= 6000 && tgtB > 4) { okN = 0; tgtB--; } // 6000 blok = 60 dtk lancar
    return true;
  }
  void process(float* b) {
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

struct Mixer {
  std::mutex mx; std::map<std::string, std::shared_ptr<Src>> srcs; Bus bus[NBUS];
  float out[NBUS + 1][BLK * 2]; // [NBUS] = monitor (Master, atau jumlah sumber solo)
  float nat[BLK * 2];             // jumlah sumber mesin (tanpa sumber KLM "_…") ke Master — untuk meter LUFS & mix-minus di KLM
  std::shared_ptr<Src> get(const std::string& id, bool make) {
    std::lock_guard<std::mutex> l(mx); auto it = srcs.find(id);
    if (it != srcs.end()) return it->second; if (!make) return nullptr;
    auto s = std::make_shared<Src>(); s->id = id; srcs[id] = s; return s;
  }
  void del(const std::string& id) { std::lock_guard<std::mutex> l(mx); srcs.erase(id); }
  // satu blok 10 ms ke out[bus]
  void block() {
    for (auto& b : out) std::fill(b, b + BLK * 2, 0.f);
    std::fill(nat, nat + BLK * 2, 0.f); float solo2[BLK * 2]; std::fill(solo2, solo2 + BLK * 2, 0.f);
    std::vector<std::shared_ptr<Src>> list; { std::lock_guard<std::mutex> l(mx); for (auto& kv : srcs) list.push_back(kv.second); }
    bool solo = false; for (auto& s : list) { std::lock_guard<std::mutex> l(s->mx); solo = solo || s->solo; }
    float tmp[BLK * 2];
    for (auto& s : list) {
      std::lock_guard<std::mutex> l(s->mx);
      const bool any = s->pull(tmp);
      std::copy(tmp, tmp + BLK * 2, s->raw); s->rawOk = any;
      s->process(tmp);
      if (!any || s->remote) continue;
      for (int b = 0; b < NBUS; b++) if (s->sends & (1u << b)) { float* o = out[b]; for (int i = 0; i < BLK * 2; i++) o[i] += tmp[i]; }
      if ((s->sends & 1u) && !s->id.empty() && s->id[0] != '_') for (int i = 0; i < BLK * 2; i++) nat[i] += tmp[i];
      if (s->solo) for (int i = 0; i < BLK * 2; i++) solo2[i] += tmp[i]; // solo = hanya di monitor (seperti vMix), siaran tidak berubah
    }
    for (int b = 0; b < NBUS; b++) {
      Bus& B = bus[b]; float* o = out[b]; const float g = B.mute ? 0.f : B.gain; float m0 = 0, m1 = 0;
      const bool lim = b == 0 || B.lim; const float ceil = 0.891f; // −1 dBFS
      for (int i = 0; i < BLK; i++) {
        float l = o[i * 2] * g, r = o[i * 2 + 1] * g;
        if (lim) { const float pk = std::max(std::fabs(l), std::fabs(r)) * B.limG; if (pk > ceil) B.limG *= ceil / pk; else B.limG += (1.f - B.limG) * 0.0001f; /* pulih ±200 ms (dulu ±70 ms: gain naik-turun cepat terdengar pecah) */ l *= B.limG; r *= B.limG; }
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
        else if (k == "d") s.delayMs = v; else if (k == "r") s.remote = v != 0; else if (k == "hp") s.hp = std::max(0.f, std::min(1000.f, v)); else if (k == "s") s.sends = (unsigned)v & 0xFF; else if (k == "solo") s.solo = v != 0;
        else if (k == "eql") { s.eq[0] = v; s.eqDirty = true; } else if (k == "eqm") { s.eq[1] = v; s.eqDirty = true; } else if (k == "eqh") { s.eq[2] = v; s.eqDirty = true; }
        else if (k == "gt") s.gateDb = v; else if (k == "ct") s.cThr = v; else if (k == "cr") s.cRatio = std::max(1.f, v);
        else if (k == "ca") s.cAtk = v; else if (k == "cl") s.cRel = v; else if (k == "cm") s.cMake = v;
      }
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
