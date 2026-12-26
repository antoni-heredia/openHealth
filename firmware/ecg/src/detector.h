// Beats on the device, for the Heart Rate Service: a streaming Pan-Tompkins (1985), plain C++ so it is tested on a
// computer too (test/detector_test.cpp, against the MIT-BIH strips in core/fixtures). The app doesn't use these
// beats: it analyses the whole strip again with core/ecg.ts.
#pragma once
#include <math.h>
#include <stdint.h>
#include <string.h>

class Biquad {
 public:
  // RBJ cookbook, Q = 1/sqrt(2) (Butterworth)
  void lowpass(float hz, float fc) { design(hz, fc, false); }
  void highpass(float hz, float fc) { design(hz, fc, true); }
  float step(float x) {
    float y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    return y;
  }
  void reset() { z1 = z2 = 0; }

 private:
  float b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, z1 = 0, z2 = 0;
  void design(float hz, float fc, bool high) {
    const float w = 2 * (float)M_PI * fc / hz, c = cosf(w), alpha = sinf(w) / (2 * (float)M_SQRT1_2);
    const float a0 = 1 + alpha;
    if (high) { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
    else { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 = -2 * c / a0; a2 = (1 - alpha) / a0;
    reset();
  }
};

class BeatDetector {
 public:
  static const int MAX_WINDOW = 160;  // 150 ms at up to 1000 Hz

  void begin(float sampleHz) {
    hz = sampleHz;
    hp.highpass(hz, 5); lp.lowpass(hz, 15);
    window = (int)(0.150f * hz + 0.5f);
    if (window > MAX_WINDOW) window = MAX_WINDOW;
    if (window < 1) window = 1;
    reset();
  }

  // The sample number (from begin or reset) of the last beat push() confirmed, -1 before the first. It is where the
  // filtered QRS peaks, a steady few tens of ms after the R wave.
  long beatAt() const { return lastBeat; }

  // Back to learning, after the electrodes come off or a change of rate
  void reset() {
    hp.reset(); lp.reset();
    memset(d, 0, sizeof d); memset(win, 0, sizeof win);
    sum = 0; wi = 0; n = 0; prev = 0; rising = false; armed = true;
    learnMax = 0; learnSum = 0; spki = npki = 0;
    lastBeat = -1; lastPeak = 0; rrAvg = 0;
    best = 0; bestAt = -1; segMax = 0; segAt = -1;
    cand = false; candEnd = 0; candMwi = 0; candY = 0; candAt = -1;
  }

  // One sample, any unit. Returns the RR in milliseconds when a beat is confirmed (0 for the first one), else -1.
  // A beat comes out a little late (the filters, the window, the search back), never twice.
  long push(float x) {
    float y = lp.step(hp.step(x)), ay = fabsf(y);
    // Five-point derivative, squared, then the 150 ms moving window
    float der = (2 * y + d[0] - d[2] - 2 * d[3]) / 8;
    d[3] = d[2]; d[2] = d[1]; d[1] = d[0]; d[0] = y;
    float sq = der * der;
    sum += sq - win[wi]; win[wi] = sq; wi = (wi + 1) % window;
    if (sum < 0) sum = 0;
    float m = sum / window;
    long at = n++;

    const long learn = (long)(2 * hz);
    if (at < learn) {
      if (m > learnMax) learnMax = m;
      learnSum += m;
      if (at == learn - 1) { spki = learnMax / 3; npki = learnSum / learn / 2; }
      // Where the filtered signal peaks in each rise of the window, so a beat right after learning lands well
      if (m > prev && !rising) { segMax = 0; segAt = -1; }
      if (ay > segMax) { segMax = ay; segAt = at; }
      // A QRS still going on when learning ends is not a beat to start from
      armed = m < learnMax / 6;
      rising = m > prev;
      prev = m;
      return -1;
    }

    long rr = -1;
    const float th = threshold();
    if (m < th * 0.5f) armed = true;

    if (cand) {
      // A QRS: over the next 150 ms, its biggest window value and where the filtered signal peaks
      if (m > candMwi) candMwi = m;
      if (ay > candY) { candY = ay; candAt = at; }
      if (at >= candEnd) { cand = false; rr = confirm(candMwi, candAt); }
    } else if (armed && m > th && (lastBeat < 0 || at - lastBeat > (long)(0.2f * hz))) {
      cand = true; armed = false; candEnd = at + window; candMwi = m; candY = ay; candAt = at;
      // The peak may have started a little before the window crossed the threshold
      if (segAt >= 0 && segMax > candY) { candY = segMax; candAt = segAt; }
    } else {
      // Under the threshold: noise peaks, and the biggest of them for the search back
      if (m > prev && !rising) { segMax = 0; segAt = -1; }
      if (ay > segMax) { segMax = ay; segAt = at; }
      if (m < prev && rising) {
        npki = 0.125f * prev + 0.875f * npki;
        if (prev > best && segAt > lastBeat) { best = prev; bestAt = segAt; }
      }
    }
    rising = m > prev;
    prev = m;

    // Search back: nothing for 1.66 RR, take the biggest peak since the last beat if it reaches half the threshold
    if (rr < 0 && !cand && lastBeat >= 0 && rrAvg > 0 && at - lastBeat > (long)(1.66f * rrAvg) && bestAt > lastBeat &&
        best > th / 2) {
      spki = 0.25f * best + 0.75f * spki;
      rr = beat(best, bestAt);
    }
    return rr;
  }

 private:
  float hz = 500;
  Biquad hp, lp;
  float d[4], win[MAX_WINDOW], sum, prev;
  int window = 75, wi;
  long n, lastBeat, bestAt, segAt, candEnd, candAt;
  bool rising, armed, cand;
  float learnMax, learnSum, spki, npki, lastPeak, rrAvg, best, segMax, candMwi, candY;

  float threshold() const { return npki + 0.25f * (spki - npki); }

  long confirm(float v, long at) {
    // A T wave: soon after a beat and much smaller than it
    if (lastBeat >= 0 && at - lastBeat < (long)(0.36f * hz) && v < lastPeak / 2) {
      npki = 0.125f * v + 0.875f * npki;
      return -1;
    }
    if (lastBeat >= 0 && at - lastBeat < (long)(0.2f * hz)) return -1;
    spki = 0.125f * v + 0.875f * spki;
    return beat(v, at);
  }

  long beat(float v, long at) {
    long rr = 0;
    if (lastBeat >= 0) {
      long samples = at - lastBeat;
      rrAvg = rrAvg > 0 ? 0.875f * rrAvg + 0.125f * samples : samples;
      rr = (long)(samples * 1000.0f / hz + 0.5f);
    }
    lastBeat = at; lastPeak = v; best = 0; bestAt = -1;
    return rr;
  }
};
