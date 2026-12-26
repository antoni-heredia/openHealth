// The device's beat detector against the beats cardiologists marked on MIT-BIH strips (core/fixtures/mitdb), at the
// strips' 360 Hz and resampled to the 250 and 500 Hz the device records at.
//   g++ -std=c++17 -O2 -o /tmp/detector test/detector_test.cpp && /tmp/detector ../../core/fixtures/mitdb
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

#include "../src/detector.h"

static std::vector<double> numbers(const std::string& json, const std::string& key) {
  std::vector<double> out;
  size_t at = json.find("\"" + key + "\":[");
  if (at == std::string::npos) return out;
  const char* p = json.c_str() + at + key.size() + 4;
  while (*p && *p != ']') {
    char* end;
    double v = strtod(p, &end);
    if (end == p) break;
    out.push_back(v);
    p = end;
    if (*p == ',') p++;
  }
  return out;
}

static std::vector<double> resample(const std::vector<double>& x, double from, double to) {
  std::vector<double> y;
  for (size_t i = 0;; i++) {
    double t = i * from / to;
    size_t k = (size_t)t;
    if (k + 1 >= x.size()) break;
    y.push_back(x[k] + (x[k + 1] - x[k]) * (t - k));
  }
  return y;
}

int failures = 0;

static void check(bool ok, const char* what, const std::string& name, double value) {
  printf("  %s %-28s %s %.3f\n", ok ? "ok  " : "FAIL", what, name.c_str(), value);
  if (!ok) failures++;
}

int main(int argc, char** argv) {
  std::string dir = argc > 1 ? argv[1] : "../../core/fixtures/mitdb";
  for (const char* record : {"100", "105", "119"}) {
    std::ifstream f(dir + "/" + record + ".json");
    if (!f) { printf("FAIL no %s/%s.json\n", dir.c_str(), record); return 1; }
    std::stringstream ss;
    ss << f.rdbuf();
    std::string json = ss.str();
    std::vector<double> samples = numbers(json, "samples"), marked = numbers(json, "beats");
    const double source = 360;

    for (double hz : {360.0, 250.0, 500.0}) {
      std::vector<double> x = resample(samples, source, hz);
      BeatDetector det;
      det.begin((float)hz);
      std::vector<double> found, rr;
      for (double v : x) {
        long r = det.push((float)v);
        if (r >= 0) { found.push_back(det.beatAt() / hz); if (r > 0) rr.push_back(r); }
      }
      // The detector's beats come a fixed time after the R wave: its delay is the median gap to the nearest mark
      std::vector<double> gaps;
      for (double t : found) {
        double bestGap = 1e9;
        for (double m : marked) if (std::fabs(t - m / source) < std::fabs(bestGap)) bestGap = t - m / source;
        gaps.push_back(bestGap);
      }
      std::sort(gaps.begin(), gaps.end());
      double delay = gaps.empty() ? 0 : gaps[gaps.size() / 2];
      // Marks after the 2 s of learning (plus the delay), up to the end
      const double from = 2.0, to = x.size() / hz - 0.5;
      int expected = 0, hit = 0, counted = 0, right = 0;
      for (double m : marked) {
        double t = m / source;
        if (t < from || t > to) continue;
        expected++;
        for (double b : found) if (std::fabs(b - delay - t) < 0.15) { hit++; break; }
      }
      for (double b : found) {
        double t = b - delay;
        if (t < from || t > to) continue;
        counted++;
        for (double m : marked) if (std::fabs(t - m / source) < 0.15) { right++; break; }
      }
      std::string name = std::string(record) + " @" + std::to_string((int)hz) + " Hz";
      printf("%s: %d of %d marked found, %d of %d found are beats, delay %.0f ms\n", name.c_str(), hit, expected, right,
             counted, delay * 1000);
      check(expected > 0 && hit >= 0.97 * expected, "sensitivity >= 0.97", name, expected ? (double)hit / expected : 0);
      check(counted > 0 && right >= 0.97 * counted, "precision >= 0.97", name, counted ? (double)right / counted : 0);
      check(delay >= 0 && delay < 0.25, "delay under 250 ms", name, delay);
      if (std::string(record) == "100") {
        // A regular rhythm: each RR within 15 ms of the marked one
        std::vector<double> err;
        for (size_t i = 1; i < found.size(); i++) {
          double a = found[i - 1] - delay, b = found[i] - delay, best = 1e9;
          for (size_t k = 1; k < marked.size(); k++) {
            if (std::fabs(marked[k] / source - b) < 0.15 && std::fabs(marked[k - 1] / source - a) < 0.15)
              best = std::fabs((b - a) - (marked[k] - marked[k - 1]) / source);
          }
          if (best < 1e9) err.push_back(best);
        }
        std::sort(err.begin(), err.end());
        double worst = err.empty() ? 1 : err.back();
        check(!err.empty() && worst < 0.015, "RR within 15 ms", name, worst);
      }
    }
  }
  printf(failures ? "\n%d checks failed\n" : "\nall checks passed\n", failures);
  return failures ? 1 : 0;
}
