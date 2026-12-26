# Building the ECG device

An ESP32 board, an AD8232 module and three electrodes. The firmware is in `firmware/ecg/`; what it says over Bluetooth
is in docs/ECG_BLE.md.

> **Battery only.** Never put the electrodes on while the board is plugged into a computer or a charger over USB: a
> fault in what is plugged in would reach your chest. Flash, unplug, then put the electrodes on. This is a hobby
> device, not a medical one: it doesn't diagnose anything.

## Parts

- An ESP32 board. Ready: the **LilyGO TTGO T-Display** (screen, battery connector and charger on the board), the
  **ESP32-C3 SuperMini**, the ESP32-C3-DevKitM-1, a classic ESP32 DevKit (`esp32dev`) and the ESP32-S3-DevKitC-1.
- An **AD8232** module ("Single Lead Heart Rate Monitor", SparkFun or its copies) with its 3.5 mm electrode cable.
- Disposable ECG electrodes (snap, 3 per strip).
- A 3.7 V LiPo cell (500–1000 mAh is days of use). The T-Display charges it itself (JST 1.25 mm, mind the polarity);
  the other boards need a **TP4056 module with protection** (the one with DW01 and two output pads, OUT+ OUT−) between
  the cell and the board's 5V pin, and a 100k/100k divider from the cell to the battery pin to see its level.

## Wiring

The AD8232 runs at 3.3 V (never 5 V). Its OUTPUT goes to an ADC1 pin: ADC2 doesn't work while Bluetooth is on.

### LilyGO T-Display (the default)

| AD8232 | T-Display |
|---|---|
| 3.3V | 3V |
| GND | G |
| OUTPUT | 13 (left row) |
| LO+ | 21 (left row) |
| LO− | 22 (left row) |
| SDN | 27 (right row) |

13 is on ADC2, which works because the firmware never starts Wi-Fi. If the screen says "Sin senal" at start, the trace
isn't reaching the pin: check that wire and its solder joint on the board's header (on the first one built, the right
row's joints were loose). An electrode off is told by LO+/LO− and also by the trace held at a rail for 200 ms, so a
module whose LO pins give nothing still works.

The battery goes in its connector; the firmware reads it on GPIO34 (the board's divider). It has no power switch: 10 s
without a phone connected it goes to sleep (screen, AD8232 and Bluetooth off), and the right button (GPIO35) wakes it;
that button also lights the screen up again. Every other board sleeps the same way and wakes with its reset button.

### ESP32-C3 SuperMini

| AD8232 | SuperMini |
|---|---|
| 3.3V | 3.3 |
| GND | G |
| OUTPUT | 0 |
| LO+ | 6 |
| LO− | 7 |
| SDN | 10 |
| battery divider (optional) | 3 |

Keep 2, 8 and 9 free (strapping pins; 8 is the LED, 9 the BOOT button) and 20/21 (the UART).

The other boards: their pins are in `firmware/ecg/boards/<board>.h`.

## Electrodes

The usual lead I placement: **RA** (red on most cables) under the right collarbone, **LA** (yellow) under the left
one, **RL** (green, the reference) low on the left side of the belly or on the right. Clean, dry skin; stay still and
don't talk while it records.

## Flashing

With PlatformIO (`pip install platformio`), the board on USB and **no electrodes on**:

```sh
cd firmware/ecg
pio run -t upload                      # the T-Display
pio run -t upload -e esp32-c3-supermini
pio device monitor                     # what it says at start
```

Without installing anything: each release carries `openhealth-ecg-<board>.bin`, one image with everything. Open
https://espressif.github.io/esptool-js/ in Chrome or Edge, Connect, flash address `0x0`, pick the file, Program. If a
C3 SuperMini doesn't show up, hold BOOT while plugging it in.

## Another board

1. `firmware/ecg/boards/<board>.h` with the pins (copy one; `-1` for what isn't wired).
2. An `[env:<board>]` in `platformio.ini` pointing at it, with its PlatformIO `board`.
3. `.github/workflows/firmware.yml` builds every environment: add it to the list there.
