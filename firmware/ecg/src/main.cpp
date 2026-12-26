// openHealth ECG: reads an AD8232 with an ESP32 and sends it to the openHealth app over Bluetooth LE.
//
// - Heart Rate Service (0x180D): pulse, electrode contact and RR, from the beats it finds itself (detector.h). Any app
//   or watch that reads a chest strap understands it.
// - openHealth ECG service: the trace, recorded as strips when the app asks (protocol.h, docs/ECG_BLE.md).
// - Battery (0x180F) when the board measures it, and Device Information (0x180A).
//
// The AD8232 is on only while a phone is connected. Battery only: never with electrodes on and the USB plugged in
// (docs/ECG_HARDWARE.md).
#include <Arduino.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <driver/gpio.h>
#include <esp_mac.h>
#include <esp_sleep.h>
#include <esp_timer.h>

#include <algorithm>
#include <atomic>

#ifndef OH_BOARD_HEADER
#error "Pick a board: an environment in platformio.ini sets OH_BOARD_HEADER"
#endif
#include OH_BOARD_HEADER

#include "detector.h"
#include "protocol.h"
#include "ui.h"

#if !defined(OH_PIN_ECG) || !defined(OH_PIN_LO_PLUS) || !defined(OH_PIN_LO_MINUS) || !defined(OH_PIN_SDN) || \
    !defined(OH_PIN_BATTERY) || !defined(OH_ECG_GAIN) || !defined(OH_BOARD_NAME)
#error "The board header misses a pin: see boards/esp32-c3-supermini.h for the full list"
#endif

// ---- Settings, kept in flash (NVS) ----

static Preferences prefs;
static uint16_t hz = 500;        // 250 or 500
static uint16_t seconds = 30;    // strip length, 10-600
static uint16_t sleepAfter = 10; // seconds without a phone before sleeping, 0 = never (it has no power switch)
static String name;              // the name it advertises

static String defaultName() {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_BT);
  char s[24];
  snprintf(s, sizeof s, "openHealth ECG %02X%02X", mac[4], mac[5]);
  return s;
}

static void loadSettings() {
  prefs.begin("ecg", false);
  hz = prefs.getUShort("hz", 500);
  if (hz != 250 && hz != 500) hz = 500;
  seconds = prefs.getUShort("seconds", 30);
  if (seconds < 10 || seconds > 600) seconds = 30;
  sleepAfter = prefs.getUShort("sleep", 10);
  if (sleepAfter && (sleepAfter < 10 || sleepAfter > 3600)) sleepAfter = 10;
  name = prefs.isKey("name") ? prefs.getString("name", "") : "";  // asking for a missing one logs an error
  if (!name.length()) name = defaultName();
}

// ---- Sampling: a timer reads the ADC at hz into a ring the loop drains ----

static const uint16_t RING = 2048;  // 4 s at 500 Hz: room for the loop to be slow (the screen, a busy radio)
static uint16_t ring[RING];         // bits 0-14: millivolts at the ADC; bit 15: an electrode off
static std::atomic<uint16_t> head{0}, tail{0};
static std::atomic<bool> overflow{false};
static std::atomic<uint16_t> batteryMv{0};
static std::atomic<bool> recordingNow{false};  // no battery reads while a strip is recorded
static esp_timer_handle_t timer = nullptr;
static uint32_t ticks = 0;
static bool sampling = false;

static inline bool leadOff() {
  bool off = false;
#if OH_PIN_LO_PLUS >= 0
  off |= digitalRead(OH_PIN_LO_PLUS) == HIGH;
#endif
#if OH_PIN_LO_MINUS >= 0
  off |= digitalRead(OH_PIN_LO_MINUS) == HIGH;
#endif
  return off;
}

static uint16_t readBattery() {
#if OH_PIN_BATTERY >= 0
  return (uint16_t)(analogReadMilliVolts(OH_PIN_BATTERY) * OH_BATTERY_DIVIDER);
#else
  return 0;
#endif
}

// An electrode off also shows on the trace: the AD8232's output runs to a rail and stays there. Held at one for 200 ms
// counts as off, whether LO+/LO- say so or not (some modules' LO pins don't work, or aren't wired)
static const uint32_t RAIL_LOW_MV = 200, RAIL_HIGH_MV = 3050;
static uint16_t railed = 0;

static void tick(void*) {
  uint32_t mv = analogReadMilliVolts(OH_PIN_ECG);
  if (mv > 0x7FFF) mv = 0x7FFF;
  if (mv <= RAIL_LOW_MV || mv >= RAIL_HIGH_MV) { if (railed < 0xFFFF) railed++; } else railed = 0;
  const bool off = leadOff() || railed >= hz / 5;
  uint16_t v = (uint16_t)mv | (off ? 0x8000 : 0);
  uint16_t h = head.load(std::memory_order_relaxed), next = (h + 1) % RING;
  if (next == tail.load(std::memory_order_acquire)) overflow = true;
  else { ring[h] = v; head.store(next, std::memory_order_release); }
  // The battery every 10 s, here so two tasks never use the ADC at once, and never during a strip. Reading another
  // channel leaves its charge on the ADC: one read of the trace's pin right after drains it, so the next sample is clean
  if (++ticks % (10u * hz) == 0 && !recordingNow) {
    batteryMv = readBattery();
    analogReadMilliVolts(OH_PIN_ECG);
  }
}

static void startSampling() {
  if (sampling) return;
#if OH_PIN_SDN >= 0
  digitalWrite(OH_PIN_SDN, HIGH);
#endif
  tail.store(head.load());
  esp_timer_start_periodic(timer, 1000000ULL / hz);
  sampling = true;
}

static void stopSampling() {
  if (!sampling) return;
  esp_timer_stop(timer);
#if OH_PIN_SDN >= 0
  digitalWrite(OH_PIN_SDN, LOW);
#endif
  sampling = false;
}

// ---- Bluetooth ----

static NimBLEServer* server;
static NimBLECharacteristic *hrm, *battery, *info, *control, *status, *data;
static uint16_t mtu = 23;
static bool connected = false;

static OhState state = OH_IDLE;
static uint8_t lastResult = OH_OK;
static uint8_t batteryLevel = 0xFF;
static bool contact = false;

// The strip being recorded
static uint32_t target = 0, recorded = 0;
static uint16_t seq = 0;
static uint8_t packet[OH_DATA_HEADER + 2 * OH_DATA_MAX_SAMPLES];
static uint8_t count = 0, flags = 0;
static uint32_t startedAt = 0;
static bool untilStop = false;

static uint8_t perPacket() {
  int n = ((int)mtu - 3 - OH_DATA_HEADER) / 2;
  return (uint8_t)constrain(n, 1, OH_DATA_MAX_SAMPLES);
}

static void sendStatus() {
  OhStatus s = {(uint8_t)state, (uint8_t)((contact ? 0 : OH_STATUS_LEAD_OFF) | (batteryLevel != 0xFF ? OH_STATUS_HAS_BATTERY : 0)),
                batteryLevel, lastResult, hz, seconds};
  status->setValue((uint8_t*)&s, sizeof s);
  if (connected) status->notify();
}

static void setInfo() {
  char json[200];
  snprintf(json, sizeof json,
           "{\"protocol\":%d,\"firmware\":\"%s\",\"board\":\"%s\",\"hz\":%u,\"seconds\":%u,\"unitUv\":%.4f,\"lead\":\"I\","
           "\"battery\":%s,\"sleep\":%u}",
           OH_PROTOCOL, OH_FW_VERSION, OH_BOARD_NAME, hz, seconds, 1000.0 / OH_ECG_GAIN,
           OH_PIN_BATTERY >= 0 ? "true" : "false", sleepAfter);
  info->setValue((uint8_t*)json, strlen(json));
}

static void flush(bool last) {
  OhDataHeader h = {seq++, (uint8_t)(flags | (last ? OH_DATA_LAST : 0)), count};
  memcpy(packet, &h, sizeof h);
  data->setValue(packet, OH_DATA_HEADER + 2 * count);
  data->notify();
  count = 0;
  flags = 0;
}

static void finish() {
  flush(true);
  state = OH_IDLE;
  recordingNow = false;
  sendStatus();
}

static BeatDetector detector;
static Ui ui;

static void applyRate() {
  bool was = sampling;
  stopSampling();
  detector.begin(hz);
  ui.setRate(hz);
  if (was) startSampling();
}

static uint8_t command(const uint8_t* p, size_t len) {
  if (!len) return OH_UNKNOWN_COMMAND;
  const uint16_t value = len >= 3 ? (uint16_t)(p[1] | p[2] << 8) : 0;
  switch (p[0]) {
    case OH_CMD_START:
      if (state == OH_RECORDING) return OH_BUSY;
      if (len != 1 && len != 3) return OH_BAD_VALUE;
      {
        uint16_t s = len == 3 ? value : seconds;
        if (s > 600) return OH_BAD_VALUE;
        untilStop = s == 0;
        target = (s ? s : 600) * (uint32_t)hz;  // until STOP still ends at 10 minutes, the most a strip can be
      }
      recorded = 0; seq = 0; count = 0; flags = OH_DATA_FIRST; startedAt = millis();
      overflow = false;
      state = OH_RECORDING;
      recordingNow = true;
      return OH_OK;
    case OH_CMD_STOP:
      if (state == OH_RECORDING) finish();
      return OH_OK;
    case OH_CMD_SET_HZ:
      if (len != 3 || (value != 250 && value != 500)) return OH_BAD_VALUE;
      if (state == OH_RECORDING) return OH_BUSY;
      hz = value; prefs.putUShort("hz", hz); applyRate(); setInfo();
      return OH_OK;
    case OH_CMD_SET_SECONDS:
      if (len != 3 || value < 10 || value > 600) return OH_BAD_VALUE;
      seconds = value; prefs.putUShort("seconds", seconds); setInfo();
      return OH_OK;
    case OH_CMD_SET_NAME: {
      if (len < 2 || len > 21) return OH_BAD_VALUE;
      prefs.putString("name", String((const char*)p + 1, len - 1));
      return OH_OK;
    }
    case OH_CMD_SET_SLEEP:
      if (len != 3 || (value != 0 && (value < 10 || value > 3600))) return OH_BAD_VALUE;
      sleepAfter = value; prefs.putUShort("sleep", sleepAfter); setInfo();
      return OH_OK;
    case OH_CMD_RESTART:
    case OH_CMD_RESET:
      if (p[0] == OH_CMD_RESET) prefs.clear();
      delay(100);
      ESP.restart();
      return OH_OK;
    default:
      return OH_UNKNOWN_COMMAND;
  }
}

// The Bluetooth callbacks run in its own task: they only pass things on to the loop, which does the work
struct Command { uint8_t len; uint8_t bytes[22]; };
static QueueHandle_t commands;
static std::atomic<bool> linkUp{false};

class ServerEvents : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer*, ble_gap_conn_desc*) override {
    mtu = 23;
    linkUp = true;
  }
  void onDisconnect(NimBLEServer*, ble_gap_conn_desc*) override {
    linkUp = false;
    NimBLEDevice::startAdvertising();
  }
  void onMTUChange(uint16_t value, ble_gap_conn_desc*) override { mtu = value; }
};

class ControlEvents : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c) override {
    NimBLEAttValue v = c->getValue();
    Command cmd = {};
    cmd.len = (uint8_t)std::min<size_t>(v.length(), sizeof cmd.bytes);
    if (v.length() > sizeof cmd.bytes) cmd.len = 0xFF;  // too long for any command
    else memcpy(cmd.bytes, v.data(), cmd.len);
    xQueueSend(commands, &cmd, 0);
  }
};

static void startBle() {
  NimBLEDevice::init(name.c_str());
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);
  NimBLEDevice::setMTU(247);
  server = NimBLEDevice::createServer();
  server->setCallbacks(new ServerEvents());

  NimBLEService* hrs = server->createService(OH_UUID_HRS);
  hrm = hrs->createCharacteristic(OH_UUID_HRM, NIMBLE_PROPERTY::NOTIFY);
  const uint8_t chest = 1;
  hrs->createCharacteristic(OH_UUID_BSL, NIMBLE_PROPERTY::READ)->setValue(&chest, 1);
  hrs->start();

#if OH_PIN_BATTERY >= 0
  NimBLEService* bas = server->createService(OH_UUID_BAS);
  battery = bas->createCharacteristic(OH_UUID_BATTERY, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  bas->start();
#else
  battery = nullptr;
#endif

  NimBLEService* dis = server->createService(OH_UUID_DIS);
  dis->createCharacteristic(OH_UUID_MANUFACTURER, NIMBLE_PROPERTY::READ)->setValue("openHealth");
  dis->createCharacteristic(OH_UUID_MODEL, NIMBLE_PROPERTY::READ)->setValue(OH_BOARD_NAME);
  dis->createCharacteristic(OH_UUID_FIRMWARE, NIMBLE_PROPERTY::READ)->setValue(OH_FW_VERSION);
  dis->start();

  NimBLEService* ecg = server->createService(OH_UUID_ECG);
  info = ecg->createCharacteristic(OH_UUID_INFO, NIMBLE_PROPERTY::READ);
  control = ecg->createCharacteristic(OH_UUID_CONTROL, NIMBLE_PROPERTY::WRITE);
  control->setCallbacks(new ControlEvents());
  status = ecg->createCharacteristic(OH_UUID_STATUS, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
  data = ecg->createCharacteristic(OH_UUID_DATA, NIMBLE_PROPERTY::NOTIFY);
  ecg->start();
  setInfo();
  sendStatus();

  // Advertising: the ECG service (the app looks for it) and the Heart Rate one; the name in the scan response
  NimBLEAdvertisementData adv, scan;
  adv.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP);
  adv.setCompleteServices(NimBLEUUID(OH_UUID_ECG));
  adv.setCompleteServices16({NimBLEUUID(OH_UUID_HRS)});
  scan.setName(name.c_str());
  NimBLEAdvertising* a = NimBLEDevice::getAdvertising();
  a->setAdvertisementData(adv);
  a->setScanResponseData(scan);
  a->start();
}

// ---- Pulse for the Heart Rate Service ----

static uint16_t rrQueue[9];    // RR not sent yet, in 1/1024 s
static uint8_t rrQueued = 0;
static uint16_t recentRr[5];   // the last RR in ms, for the pulse
static uint8_t recentCount = 0, recentAt = 0;
static uint32_t lastBeatMs = 0;
static int pulse = 0;

static void onBeat(long rrMs) {
  lastBeatMs = millis();
  if (rrMs <= 0 || rrMs > 3000) return;
  if (rrQueued < 9) rrQueue[rrQueued++] = (uint16_t)(rrMs * 1024 / 1000);
  recentRr[recentAt] = (uint16_t)rrMs;
  recentAt = (recentAt + 1) % 5;
  if (recentCount < 5) recentCount++;
  uint16_t sorted[5];
  memcpy(sorted, recentRr, sizeof sorted);
  std::sort(sorted, sorted + recentCount);
  pulse = (int)(60000 / sorted[recentCount / 2]);
}

static void sendPulse() {
  if (!contact || millis() - lastBeatMs > 3000) { pulse = 0; recentCount = 0; rrQueued = 0; }
  uint8_t m[2 + 2 * 9];
  size_t n = 0;
  m[n++] = (contact ? 0x06 : 0x04) | (rrQueued ? 0x10 : 0);  // 8-bit pulse, contact supported (and made), RR
  m[n++] = (uint8_t)constrain(pulse, 0, 255);
  for (uint8_t i = 0; i < rrQueued; i++) { m[n++] = rrQueue[i] & 0xFF; m[n++] = rrQueue[i] >> 8; }
  rrQueued = 0;
  hrm->setValue(m, n);
  if (hrm->getSubscribedCount()) hrm->notify();
}

static uint8_t batteryPercent(uint16_t mv) {
  // A LiPo cell at rest, roughly
  static const uint16_t at[][2] = {{4200, 100}, {4100, 90}, {4000, 78}, {3900, 65}, {3800, 50},
                                   {3700, 32},  {3600, 15}, {3500, 6},  {3300, 0}};
  if (mv >= at[0][0]) return 100;
  for (int i = 1; i < 9; i++)
    if (mv >= at[i][0]) return at[i][1] + (at[i - 1][1] - at[i][1]) * (mv - at[i][0]) / (at[i - 1][0] - at[i][0]);
  return 0;
}

// ---- Sleep: no power switch, so with no phone for a while it goes to deep sleep ----

static void hold(int pin, int level) {
  if (pin < 0) return;
  pinMode(pin, OUTPUT);
  digitalWrite(pin, level);
  gpio_hold_en((gpio_num_t)pin);
}

static void goToSleep() {
  Serial.println("no phone: sleeping (the button or reset wakes it)");
  stopSampling();
  ui.sleep();
  // What stays off while it sleeps: the AD8232, the battery's divider, the LED
  hold(OH_PIN_SDN, LOW);
#if defined(OH_PIN_BATTERY_ENABLE)
  hold(OH_PIN_BATTERY_ENABLE, LOW);
#endif
#if OH_PIN_LED >= 0
  hold(OH_PIN_LED, OH_LED_ACTIVE_LOW ? HIGH : LOW);
#endif
  gpio_deep_sleep_hold_en();
#if defined(OH_PIN_WAKE)
  esp_sleep_enable_ext0_wakeup((gpio_num_t)OH_PIN_WAKE, 0);
#endif
  Serial.flush();
  esp_deep_sleep_start();
}

// ---- Checking the wiring ----

// The trace's pin for a moment with the AD8232 on: what it reads says whether OUTPUT reaches it. A loose pin reads the
// ADC's floor (about 140 mV) or whatever the last channel left; a working AD8232 sits around 1.5 V, or near a rail
// while the electrodes are off. Shown on the screen at start and sent over the serial port.
static int checkWiring() {
#if OH_PIN_SDN >= 0
  digitalWrite(OH_PIN_SDN, HIGH);
#endif
  delay(300);
  uint32_t sum = 0;
  int lo = 1 << 15, hi = 0;
  for (int i = 0; i < 64; i++) {
    int mv = analogReadMilliVolts(OH_PIN_ECG);
    sum += mv; lo = min(lo, mv); hi = max(hi, mv);
    delay(5);
  }
#if OH_PIN_SDN >= 0
  digitalWrite(OH_PIN_SDN, LOW);
#endif
  int mean = (int)(sum / 64);
  railed = 0;
  Serial.printf("wiring: pin %d reads %d mV (%d-%d), LO+ %d, LO- %d, battery %u mV\n", OH_PIN_ECG, mean, lo, hi,
                OH_PIN_LO_PLUS >= 0 ? digitalRead(OH_PIN_LO_PLUS) : -1, OH_PIN_LO_MINUS >= 0 ? digitalRead(OH_PIN_LO_MINUS) : -1,
                readBattery());
  return mean;
}

// ---- Main ----

void setup() {
  // Back from sleep: let go of the pins held while sleeping
  gpio_deep_sleep_hold_dis();
  for (int pin : {OH_PIN_SDN, OH_PIN_LED}) if (pin >= 0) gpio_hold_dis((gpio_num_t)pin);
#if defined(OH_PIN_BATTERY_ENABLE)
  gpio_hold_dis((gpio_num_t)OH_PIN_BATTERY_ENABLE);
#endif
  Serial.begin(115200);
  Serial.printf("openHealth ECG %s on %s. Battery only: unplug the USB before putting the electrodes on.\n",
                OH_FW_VERSION, OH_BOARD_NAME);
#if OH_PIN_LO_PLUS >= 0
  pinMode(OH_PIN_LO_PLUS, INPUT);
#endif
#if OH_PIN_LO_MINUS >= 0
  pinMode(OH_PIN_LO_MINUS, INPUT);
#endif
#if OH_PIN_SDN >= 0
  pinMode(OH_PIN_SDN, OUTPUT);
  digitalWrite(OH_PIN_SDN, LOW);
#endif
#if defined(OH_PIN_BATTERY_ENABLE)
  pinMode(OH_PIN_BATTERY_ENABLE, OUTPUT);
  digitalWrite(OH_PIN_BATTERY_ENABLE, HIGH);
#endif
  analogReadResolution(12);
  analogSetPinAttenuation(OH_PIN_ECG, ADC_11db);
#if OH_PIN_BATTERY >= 0
  analogSetPinAttenuation(OH_PIN_BATTERY, ADC_11db);
  batteryMv = readBattery();
#endif

  loadSettings();
  esp_timer_create_args_t args = {};
  args.callback = tick;
  args.name = "ecg";
  esp_timer_create(&args, &timer);
  commands = xQueueCreate(4, sizeof(Command));
  detector.begin(hz);
  ui.begin();
  ui.setRate(hz);
  ui.wiring(checkWiring(), OH_PIN_ECG);
  startBle();
}

void loop() {
  static uint32_t lastPulse = 0, lastBattery = 0, onSince = 0, idleSince = millis();
  static bool wasOff = true;
  const uint32_t now = millis();

  if (linkUp != connected) {
    connected = linkUp;
    if (connected) { startSampling(); detector.reset(); wasOff = true; }
    else { stopSampling(); state = OH_IDLE; recordingNow = false; }  // a strip cut by the phone going away is the app's to drop
  }
  Command cmd;
  while (xQueueReceive(commands, &cmd, 0) == pdTRUE) {
    lastResult = cmd.len == 0xFF ? OH_BAD_VALUE : command(cmd.bytes, cmd.len);
    sendStatus();
  }

  // Drain what the timer read
  uint16_t t = tail.load(std::memory_order_relaxed);
  const uint16_t h = head.load(std::memory_order_acquire);
  static int secLo = 1 << 15, secHi = 0;
  static uint32_t lastLine = 0;
  while (t != h) {
    const uint16_t v = ring[t];
    t = (t + 1) % RING;
    const int16_t mv = (int16_t)(v & 0x7FFF);
    const bool off = v & 0x8000;
    secLo = min(secLo, (int)mv); secHi = max(secHi, (int)mv);
    if (off != wasOff) { wasOff = off; if (!off) { onSince = now; detector.reset(); } }
    if (!off) {
      long rr = detector.push(mv);
      if (rr >= 0) onBeat(rr);
    }
    ui.sample(mv);
    if (state == OH_RECORDING) {
      if (overflow.exchange(false)) flags |= OH_DATA_OVERFLOW;
      packet[OH_DATA_HEADER + 2 * count] = mv & 0xFF;
      packet[OH_DATA_HEADER + 2 * count + 1] = (uint16_t)mv >> 8;
      count++;
      if (off) flags |= OH_DATA_LEAD_OFF;
      if (++recorded >= target) finish();
      else if (count >= perPacket()) flush(false);
    }
  }
  tail.store(t, std::memory_order_release);

  // Contact: lost at once, back after half a second on, so a loose clip doesn't flicker
  const bool c = sampling && !wasOff && now - onSince >= 500;
  if (c != contact) { contact = c; sendStatus(); }

  if (connected && now - lastPulse >= 1000) { lastPulse = now; sendPulse(); }
  // A line a second on the serial port while sampling: what the trace's pin read, for checking the wiring
  if (sampling && now - lastLine >= 1000) {
    lastLine = now;
    Serial.printf("ecg %d-%d mV, contact %d, pulse %d\n", secLo, secHi, contact, pulse);
    secLo = 1 << 15; secHi = 0;
  }

  if (now - lastBattery >= 5000) {
    lastBattery = now;
#if OH_PIN_BATTERY >= 0
    const uint16_t mv = sampling ? batteryMv.load() : readBattery();
    const uint8_t level = batteryPercent(mv);
    if (level != batteryLevel) {
      batteryLevel = level;
      battery->setValue(&batteryLevel, 1);
      if (connected) battery->notify();
      sendStatus();
    }
#endif
  }

  UiState s;
  s.connected = connected;
  s.recording = state == OH_RECORDING;
  s.leadOff = !contact;
  s.pulse = pulse;
  s.battery = batteryLevel == 0xFF ? -1 : batteryLevel;
  s.elapsed = s.recording ? (now - startedAt) / 1000 : 0;
  s.total = s.recording && !untilStop ? target / hz : 0;
  ui.tick(s);

  // Asleep after sleepAfter seconds with no phone: from the start, a disconnection or the button
  if (connected || state == OH_RECORDING || ui.pressed()) idleSince = now;
  if (sleepAfter && now - idleSince >= sleepAfter * 1000UL) goToSleep();

  delay(5);
}
