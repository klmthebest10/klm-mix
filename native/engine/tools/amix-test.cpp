// Uji inti mixer audio native di Linux/Windows tanpa perangkat: g++ -O2 -std=c++17 amix-test.cpp -o amix-test && ./amix-test
#include "../klm-amix-core.h"
#include <cstdio>
using namespace amix;
static int fails = 0;
static void chk(bool ok, const char* what, double v) { printf("  %s %s (%.2f)\n", ok ? "OK   " : "GAGAL", what, v); if (!ok) fails++; }
static void sine(Src& s, double f, float amp, int blocks, double& ph) {
  std::vector<int16_t> b(BLK * 2);
  for (int k = 0; k < blocks; k++) { for (int i = 0; i < BLK; i++) { const int16_t v = (int16_t)std::lround(std::sin(ph) * amp * 32767); ph += 2 * PI * f / RATE; b[i * 2] = b[i * 2 + 1] = v; } s.feed(RATE, 2, b.data(), BLK); }
}
int main() {
  { // LUFS: sinus 1 kHz stereo amplitudo 0,1 (−20 dBFS) → ±−20 LUFS; true peak ±−20 dBTP
    Mixer m; m.bus[0].lim = false; auto s = m.get("a", true); s->sends = 1; double ph = 0;
    for (int k = 0; k < 600; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 1000, 0.1f, 1, ph); } m.block(); }
    chk(std::fabs(m.loud.M + 20) < 0.6, "LUFS momentary sinus 1 kHz −20 dBFS", m.loud.M);
    chk(std::fabs(m.loud.S + 20) < 0.6, "LUFS short-term", m.loud.S);
    chk(std::fabs(m.loud.I + 20) < 0.6, "LUFS integrated", m.loud.I);
    chk(std::fabs(m.loud.TPmax + 20) < 0.5, "true peak", m.loud.TPmax);
    chk(m.loud.dur > 4, "durasi terukur (dtk)", m.loud.dur);
  }
  { // limiter true-peak: sinus 0 dBFS + gain +6 dB → puncak keluaran ≤ plafon −1 dBTP
    Mixer m; m.setMaster("g=6,lim=1,lc=-1,lr=150"); auto s = m.get("a", true); s->sends = 1; double ph = 0; float mx = 0;
    for (int k = 0; k < 300; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 997, 0.99f, 1, ph); } m.block(); if (k > 20) for (int i = 0; i < BLK * 2; i++) mx = std::max(mx, std::fabs(m.out[0][i])); }
    chk(linDb(mx) <= -0.99f, "limiter Master: puncak ≤ −1 dBFS", linDb(mx));
    chk(linDb(mx) > -3.f, "limiter Master tidak terlalu menekan", linDb(mx));
    Mixer m2; m2.setMaster("g=6,lim=0"); auto s2 = m2.get("a", true); s2->sends = 1; ph = 0; mx = 0;
    for (int k = 0; k < 100; k++) { { std::lock_guard<std::mutex> l(s2->mx); sine(*s2, 997, 0.7f, 1, ph); } m2.block(); if (k > 20) for (int i = 0; i < BLK * 2; i++) mx = std::max(mx, std::fabs(m2.out[0][i])); }
    chk(linDb(mx) > 0.f, "limiter Master bisa dimatikan (lim=0)", linDb(mx));
  }
  { // reverb: kirim rv dari sumber → Master berisi ekor sesudah sumber berhenti; tanpa kirim → sunyi
    Mixer m; auto s = m.get("a", true); s->sends = 0; s->rv = 0.5f; double ph = 0;
    for (int k = 0; k < 50; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 440, 0.5f, 1, ph); } m.block(); }
    float tail = 0; for (int k = 0; k < 30; k++) { m.block(); for (int i = 0; i < BLK * 2; i++) tail = std::max(tail, std::fabs(m.out[0][i])); }
    chk(linDb(tail) > -40.f, "reverb: ekor terdengar di Master", linDb(tail));
    Mixer m2; auto s2 = m2.get("a", true); s2->sends = 0; ph = 0; float z = 0;
    for (int k = 0; k < 50; k++) { { std::lock_guard<std::mutex> l(s2->mx); sine(*s2, 440, 0.5f, 1, ph); } m2.block(); for (int i = 0; i < BLK * 2; i++) z = std::max(z, std::fabs(m2.out[0][i])); }
    chk(z == 0.f, "tanpa kirim reverb & tanpa bus → Master sunyi", z);
  }
  { // mix-minus: nat hanya berisi sumber yang suaranya tidak ada di KLM
    Mixer m; double p1 = 0, p2 = 0, p3 = 0, p4 = 0;
    auto v = m.get("V1", true); v->sends = 1;                     // file video (mesin)
    auto mic = m.get("A1", true); mic->sends = 1; mic->local = true; // mic mesin (KLM membuka mic sendiri)
    auto h = m.get("Hcall", true); h->sends = 1;                  // tamu Call di proses kamera
    auto k = m.get("_klmM", true); k->sends = 1;                  // bus khusus KLM
    float nv = 0, all = 0;
    for (int b = 0; b < 40; b++) {
      { std::lock_guard<std::mutex> l(v->mx); sine(*v, 300, 0.1f, 1, p1); } { std::lock_guard<std::mutex> l(mic->mx); sine(*mic, 500, 0.1f, 1, p2); }
      { std::lock_guard<std::mutex> l(h->mx); sine(*h, 700, 0.1f, 1, p3); } { std::lock_guard<std::mutex> l(k->mx); sine(*k, 900, 0.1f, 1, p4); }
      m.block(); if (b > 10) for (int i = 0; i < BLK * 2; i++) { nv = std::max(nv, std::fabs(m.nat[i])); all = std::max(all, std::fabs(m.out[0][i])); }
    }
    chk(std::fabs(linDb(nv) + 20) < 1.0, "mix-minus: hanya sumber mesin (±−20 dB satu sumber)", linDb(nv));
    chk(linDb(all) > -12.f, "Master tetap berisi semua sumber", linDb(all));
  }
  { // solo: monitor = sumber solo, Master siaran tidak berubah
    Mixer m; double p1 = 0, p2 = 0; auto a = m.get("a", true); a->sends = 1; auto b = m.get("_klmS", true); b->sends = 0; b->solo = true;
    float mon = 0, mst = 0;
    for (int k = 0; k < 30; k++) { { std::lock_guard<std::mutex> l(a->mx); sine(*a, 300, 0.1f, 1, p1); } { std::lock_guard<std::mutex> l(b->mx); sine(*b, 600, 0.3f, 1, p2); } m.block();
      if (k > 10) for (int i = 0; i < BLK * 2; i++) { mon = std::max(mon, std::fabs(m.out[NBUS][i])); mst = std::max(mst, std::fabs(m.out[0][i])); } }
    chk(std::fabs(linDb(mon) - linDb(0.3f)) < 1.0, "solo sumber KLM (_klmS) → monitor", linDb(mon));
    chk(std::fabs(linDb(mst) + 20) < 1.0, "solo tidak mengubah Master siaran", linDb(mst));
  }
  { // rak efek native: gain −12 dB per input, reverb paralel, bypass
    Mixer m; auto s = m.get("a", true); s->sends = 1; double ph = 0; float pk0 = 0, pk1 = 0, pk2 = 0;
    for (int k = 0; k < 40; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 500, 0.5f, 1, ph); } m.block(); if (k > 20) for (int i = 0; i < BLK * 2; i++) pk0 = std::max(pk0, std::fabs(m.out[0][i])); }
    m.setFx("a", "g1|gain|1|1|db=-12,inv=0");
    for (int k = 0; k < 40; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 500, 0.5f, 1, ph); } m.block(); if (k > 20) for (int i = 0; i < BLK * 2; i++) pk1 = std::max(pk1, std::fabs(m.out[0][i])); }
    chk(std::fabs(linDb(pk1) - linDb(pk0) + 12) < 0.5, "rak input: gain −12 dB", linDb(pk1) - linDb(pk0));
    m.setFx("a", "g1|gain|0|1|db=-12,inv=0;r1|reverb|1|0.5|ir=room,decay=0.8");
    for (int k = 0; k < 60; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 500, 0.5f, 1, ph); } m.block(); }
    float tail = 0; for (int k = 0; k < 30; k++) { m.block(); for (int i = 0; i < BLK * 2; i++) tail = std::max(tail, std::fabs(m.out[0][i])); }
    chk(linDb(tail) > -50.f, "rak input: reverb paralel berekor & gain dibypass", linDb(tail));
    m.setFx("_master", "l1|gain|1|1|db=-6,inv=0"); ph = 0;
    for (int k = 0; k < 120; k++) { { std::lock_guard<std::mutex> l(s->mx); sine(*s, 500, 0.5f, 1, ph); } m.block(); if (k > 100) for (int i = 0; i < BLK * 2; i++) pk2 = std::max(pk2, std::fabs(m.out[0][i])); }
    chk(pk2 > 0 && pk2 < pk0 * 0.6f, "rak Master: gain −6 dB", linDb(pk2) - linDb(pk0));
  }
  { // mix-minus per tamu (amm2): tamu tidak mendengar dirinya sendiri
    Mixer m; double p1 = 0, p2 = 0; auto v = m.get("V1", true); v->sends = 1; auto g = m.get("Hg", true); g->sends = 1;
    { std::lock_guard<std::mutex> l(m.mmMx); m.mmIds = { "Hg" }; }
    float own = 0, oth = 0;
    for (int k = 0; k < 40; k++) { { std::lock_guard<std::mutex> l(v->mx); sine(*v, 300, 0.1f, 1, p1); } { std::lock_guard<std::mutex> l(g->mx); sine(*g, 900, 0.3f, 1, p2); } m.block();
      if (k > 10) { std::lock_guard<std::mutex> l(m.mmMx); auto& o = m.mmOut["Hg"]; for (int i = 0; i < BLK * 2; i++) oth = std::max(oth, std::fabs(o[i])); } }
    (void)own; chk(std::fabs(linDb(oth) + 20) < 1.0, "mix-minus tamu: hanya suara lain (±−20 dB), suara tamu (−10 dB) tidak ikut", linDb(oth));
  }
  printf("HASIL amix: %s\n", fails ? "GAGAL" : "OK");
  return fails ? 1 : 0;
}
