# The ECG device over Bluetooth LE

What the openHealth ECG firmware (`firmware/ecg/`) offers, so the app (`core/ecgBle.ts`) or anything else can read it.
The firmware's `src/protocol.h` is the same thing in C; change both together and bump the protocol number.

Protocol **1**. All numbers are little endian.

## Finding it

It advertises the **openHealth ECG service** (128-bit UUID below) and the standard **Heart Rate Service** (`0x180D`);
its name, in the scan response, is `openHealth ECG XXXX` (the last two bytes of its Bluetooth address) until it is
renamed. Look for the ECG service UUID, not the name.

## Standard services

| Service | Characteristic | What |
|---|---|---|
| Heart Rate `0x180D` | Heart Rate Measurement `0x2A37` (notify) | once a second while a phone is connected: 8-bit pulse (0 when there is none), sensor contact (supported; made or not: the electrodes), the RR intervals since the last one in 1/1024 s |
| | Body Sensor Location `0x2A38` (read) | 1, chest |
| Battery `0x180F` (only on boards that measure it) | Battery Level `0x2A19` (read, notify) | 0–100 |
| Device Information `0x180A` | `0x2A29` / `0x2A24` / `0x2A26` (read) | `openHealth` / the board (`lilygo-t-display`…) / the firmware version |

The pulse and RR come from a beat detector on the device (a streaming Pan-Tompkins, `firmware/ecg/src/detector.h`):
any app that reads a chest strap shows them. The app doesn't keep them: it analyses the whole strip again
(`core/ecg.ts`).

## openHealth ECG service

Service `efef0001-9b23-4ec0-afdc-55157cb87819`; its characteristics share the base, `efefXXXX-9b23-4ec0-afdc-55157cb87819`:

| UUID | Name | Properties |
|---|---|---|
| `efef0002-…` | Info | read |
| `efef0003-…` | Control | write (with response) |
| `efef0004-…` | Status | read, notify |
| `efef0005-…` | Data | notify |

### Info

UTF-8 JSON, what the samples mean:

```json
{"protocol":1,"firmware":"0.1.5","board":"lilygo-t-display","hz":500,"seconds":30,"unitUv":0.9091,"lead":"I","battery":true,"sleep":10}
```

- `hz`: samples a second (250 or 500).
- `unitUv`: microvolts at the skin per sample unit. Samples are millivolts at the ESP32's ADC; the AD8232 module
  multiplies by 1100, so one unit is 1000 / 1100 µV. The trace sits around 1500 (the AD8232's mid-rail): only the
  changes matter, the analysis filters the rest out.
- `seconds`: the strip length START uses.
- `lead`: `I` with the usual placement (right arm, left arm, right leg as reference).
- `sleep`: seconds without a phone connected before it goes to deep sleep (0: never; firmware before 0.1.5 leaves it
  out). Asleep it doesn't advertise: its button (the T-Display's right one) or its reset button wakes it.

Read it again after a SET command: it changes.

### Control

One command per write: its byte, then its value.

| Byte | Command | Value | |
|---|---|---|---|
| `0x01` | START | none, or u16 seconds | record a strip: the configured length, the given one (up to 600), or 0 for until STOP (still ending at 600 s) |
| `0x02` | STOP | | end the strip now |
| `0x10` | SET_HZ | u16, 250 or 500 | kept on the device |
| `0x11` | SET_SECONDS | u16, 10–600 | kept |
| `0x12` | SET_NAME | UTF-8, 1–20 bytes | kept; advertised from the next start |
| `0x13` | SET_SLEEP | u16, 10–3600, or 0 | seconds without a phone before it sleeps (0: never), kept; 10 by default |
| `0x20` | RESTART | | |
| `0x7F` | RESET | | forget the settings, restart |

The answer comes in Status (`result`), notified after every command.

### Status

8 bytes, notified after each command and whenever something in it changes:

| Byte | Field | |
|---|---|---|
| 0 | state | 0 idle, 1 recording |
| 1 | flags | bit 0: an electrode is off now; bit 1: battery is a real reading |
| 2 | battery | 0–100, 255 when not measured |
| 3 | result | of the last command: 0 ok, 1 unknown command, 2 bad value, 3 busy (not while recording) |
| 4–5 | hz | u16 |
| 6–7 | seconds | u16 |

### Data

While recording, packets of samples:

| Bytes | Field | |
|---|---|---|
| 0–1 | seq | u16, 0 for the strip's first packet, +1 each |
| 2 | flags | bit 0: an electrode was off in this packet; bit 1: first packet; bit 2: last packet; bit 3: the device dropped samples before this packet |
| 3 | count | samples in this packet |
| 4… | samples | `count` × int16 |

With a 247-byte MTU a packet carries 120 samples (four a second at 500 Hz); with a smaller one, fewer. **The app asks
for MTU 247 before START** (Android: `requestMtu(247)`), and a high connection priority while recording.

A strip ends with a packet with the last bit, which may be empty. The app keeps it only if no `seq` is missing and no
packet says samples were dropped; the share of packets with an electrode off becomes the strip's `leadOff`. If the
phone disconnects, the device stops recording and the strip is dropped.

## Later

The Generic Health Sensor service (`0x1840`, Bluetooth SIG 2024) has an ECG waveform: when Android and its libraries
take it, the firmware adds it beside this service, and this one stays for older apps.
