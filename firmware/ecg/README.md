# openHealth ECG firmware

An ESP32 + AD8232 single-lead ECG for the openHealth app: the standard Heart Rate Service plus its own service for the
trace (docs/ECG_BLE.md). Building and wiring it: docs/ECG_HARDWARE.md. **Battery only: never with electrodes on and
the USB plugged in.**

```
platformio.ini     one environment per board (the T-Display by default)
boards/<board>.h   each board's pins
src/main.cpp       sampling (a timer at 250/500 Hz), Bluetooth, settings in flash
src/protocol.h     UUIDs, commands, packets (docs/ECG_BLE.md says the same)
src/detector.h     beats for the Heart Rate Service: a streaming Pan-Tompkins
src/ui.h           the T-Display's screen, or the board's LED
test/              the detector against the MIT-BIH strips in core/fixtures/mitdb
scripts/merge.py   after a build, openhealth-ecg-<board>.bin: one image to flash at 0x0
```

```sh
pio run                     # build the T-Display; -e <board> for another, see platformio.ini
pio run -t upload           # flash it
g++ -std=c++17 -O2 -o /tmp/detector test/detector_test.cpp && /tmp/detector ../../core/fixtures/mitdb
```

Its version is `OH_FW_VERSION` in platformio.ini, apart from the app's: bump it when the firmware changes. The binaries
are attached to every openHealth release.
