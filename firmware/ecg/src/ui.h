// What the device shows: the T-Display's screen, or the board's LED, or nothing. Texts in Spanish and without accents
// (the screen's fonts are plain ASCII).
#pragma once
#include <Arduino.h>
#include <driver/gpio.h>

struct UiState {
  bool connected = false, recording = false, leadOff = false;
  int pulse = 0;         // beats per minute, 0 if none
  int battery = -1;      // 0-100, -1 if not measured
  int elapsed = 0, total = 0;  // seconds of the strip being recorded (total 0: until STOP)
};

#if defined(OH_DISPLAY_ST7789)
#include <TFT_eSPI.h>

class Ui {
 public:
  void begin() {
    gpio_hold_dis((gpio_num_t)TFT_BL);
    tft.init();
    tft.setRotation(1);  // landscape, the USB on the right
    tft.fillScreen(TFT_BLACK);
#if defined(OH_PIN_BUTTON)
    pinMode(OH_PIN_BUTTON, INPUT);
#endif
    wake();
  }

  // A sample of the trace (any unit), for the moving line at the bottom
  void sample(float v) {
    // A slow high-pass so the line stays in its band, and a slow envelope to scale it
    base += (v - base) * 0.005f;
    float x = v - base;
    if (fabsf(x) > env) env = fabsf(x); else env *= 0.9995f;
    if (env < 150) env = 150;  // a floor, so the ADC's noise never fills the screen like a heartbeat
    if (x < colMin) colMin = x;
    if (x > colMax) colMax = x;
    if (++colSamples >= perColumn) { pending = true; }
  }

  void setRate(int hz) { perColumn = hz / 100 > 0 ? hz / 100 : 1; }  // 100 columns a second: 2.4 s on the screen

  // At start: what the trace's pin read with the AD8232 on, for 3 s
  void wiring(int mv, int pin) {
    char line[40];
    tft.fillScreen(TFT_BLACK);
    tft.setTextDatum(TL_DATUM);
    tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
    tft.drawString("Comprobando el AD8232", 4, 4, 2);
    snprintf(line, sizeof line, "Pin %d: %d mV", pin, mv);
    const bool none = mv < 250;
    tft.setTextColor(none ? TFT_ORANGE : TFT_GREEN, TFT_BLACK);
    tft.drawString(line, 4, 34, 4);
    tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
    snprintf(line, sizeof line, none ? "Sin senal: revisa OUTPUT -> %d" : "Llega senal del AD8232", pin);
    tft.drawString(line, 4, 80, 2);
    delay(3000);
    tft.fillScreen(TFT_BLACK);
  }

  void tick(const UiState& s) {
    unsigned long now = millis();
#if defined(OH_PIN_BUTTON)
    if (digitalRead(OH_PIN_BUTTON) == LOW) wake();
#endif
    if (s.connected || s.recording) lastActive = now;
    if (lit && now - lastActive > 30000) { lit = false; digitalWrite(TFT_BL, !TFT_BACKLIGHT_ON); }
    if (s.connected && pending) column();
    if (now - lastText < 250 && same(s)) return;
    lastText = now; shown = s;
    text(s);
  }

  void wake() {
    lastActive = millis();
    if (!lit) { lit = true; pinMode(TFT_BL, OUTPUT); digitalWrite(TFT_BL, TFT_BACKLIGHT_ON); }
  }

  // The button is down now
  bool pressed() {
#if defined(OH_PIN_BUTTON)
    return digitalRead(OH_PIN_BUTTON) == LOW;
#else
    return false;
#endif
  }

  // Before deep sleep: say so, then the screen off (its controller asleep, the backlight held off)
  void sleep() {
    wake();
    tft.fillScreen(TFT_BLACK);
    tft.setTextDatum(TL_DATUM);
    tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
    tft.drawString("En espera", 4, 30, 4);
    tft.drawString("Pulsa el boton para encender", 4, 70, 2);
    delay(1500);
    tft.writecommand(0x10);  // ST7789 SLPIN
    digitalWrite(TFT_BL, !TFT_BACKLIGHT_ON);
    gpio_hold_en((gpio_num_t)TFT_BL);
  }

 private:
  TFT_eSPI tft;
  static const int TOP = 0, TRACE_Y = 75, TRACE_H = 60, W = 240;
  bool lit = false, pending = false;
  unsigned long lastActive = 0, lastText = 0;
  UiState shown;
  float base = 0, env = 1, colMin = 1e9, colMax = -1e9;
  int colSamples = 0, perColumn = 5, x = 0;

  bool same(const UiState& s) const {
    return s.connected == shown.connected && s.recording == shown.recording && s.leadOff == shown.leadOff &&
           s.pulse == shown.pulse && s.battery == shown.battery && s.elapsed == shown.elapsed;
  }

  void text(const UiState& s) {
    tft.setTextDatum(TL_DATUM);
    // Top line: what it is doing, and the battery
    char line[32];
    const char* what = s.leadOff && s.connected ? "Electrodo suelto" : s.recording ? "Grabando" : s.connected ? "Conectado" : "Esperando al movil";
    uint16_t colour = s.leadOff && s.connected ? TFT_ORANGE : s.recording ? TFT_RED : s.connected ? TFT_GREEN : TFT_LIGHTGREY;
    tft.fillRect(0, TOP, W, 20, TFT_BLACK);
    tft.setTextColor(colour, TFT_BLACK);
    if (s.recording) {
      if (s.total) snprintf(line, sizeof line, "%s %d/%d s", what, s.elapsed, s.total);
      else snprintf(line, sizeof line, "%s %d s", what, s.elapsed);
      tft.drawString(line, 4, TOP + 2, 2);
    } else tft.drawString(what, 4, TOP + 2, 2);
    if (s.battery >= 0) {
      snprintf(line, sizeof line, "%d%%", s.battery);
      tft.setTextDatum(TR_DATUM);
      tft.setTextColor(s.battery < 15 ? TFT_RED : TFT_LIGHTGREY, TFT_BLACK);
      tft.drawString(line, W - 4, TOP + 2, 2);
      tft.setTextDatum(TL_DATUM);
    }
    // The pulse, big
    tft.fillRect(0, 22, W, 52, TFT_BLACK);
    if (s.connected) {
      tft.setTextColor(TFT_WHITE, TFT_BLACK);
      if (s.pulse > 0) {
        snprintf(line, sizeof line, "%d", s.pulse);
        tft.drawString(line, 4, 24, 7);
        tft.setTextColor(TFT_LIGHTGREY, TFT_BLACK);
        tft.drawString("lpm", 4 + tft.textWidth(line, 7) + 6, 50, 4);
      } else {
        tft.setTextColor(TFT_DARKGREY, TFT_BLACK);
        tft.drawString("--", 4, 24, 7);
      }
    } else {
      tft.setTextColor(TFT_DARKGREY, TFT_BLACK);
      tft.drawString("openHealth ECG", 4, 34, 4);
      tft.fillRect(0, TRACE_Y, W, TRACE_H, TFT_BLACK);
      x = 0;
    }
  }

  // One column of the trace, drawn over the oldest one, with a gap just ahead of it
  void column() {
    pending = false;
    float lo = colMin, hi = colMax;
    colMin = 1e9; colMax = -1e9; colSamples = 0;
    const float scale = (TRACE_H / 2 - 2) / (env > 1e-3f ? env : 1e-3f);
    int y0 = TRACE_Y + TRACE_H / 2 - (int)(hi * scale), y1 = TRACE_Y + TRACE_H / 2 - (int)(lo * scale);
    y0 = constrain(y0, TRACE_Y, TRACE_Y + TRACE_H - 1);
    y1 = constrain(y1, TRACE_Y, TRACE_Y + TRACE_H - 1);
    tft.drawFastVLine(x, TRACE_Y, TRACE_H, TFT_BLACK);
    tft.drawFastVLine((x + 4) % W, TRACE_Y, TRACE_H, TFT_BLACK);
    tft.drawFastVLine(x, y0, y1 - y0 + 1, TFT_GREEN);
    x = (x + 1) % W;
  }
};

#else

// The LED: slow blink waiting for the phone, on when connected, fast blink while recording
class Ui {
 public:
  void begin() {
#if OH_PIN_LED >= 0
    pinMode(OH_PIN_LED, OUTPUT);
    set(false);
#endif
  }
  void sample(float) {}
  void setRate(int) {}
  void wiring(int, int) {}
  bool pressed() { return false; }
  void sleep() {}
  void wake() {}
  void tick(const UiState& s) {
#if OH_PIN_LED >= 0
    unsigned long t = millis();
    set(s.recording ? (t / 125) % 2 : s.connected ? true : (t % 2000) < 100);
#else
    (void)s;
#endif
  }

 private:
  void set(bool on) {
#if OH_PIN_LED >= 0
    digitalWrite(OH_PIN_LED, (on ^ (OH_LED_ACTIVE_LOW != 0)) ? HIGH : LOW);
#else
    (void)on;
#endif
  }
};

#endif
