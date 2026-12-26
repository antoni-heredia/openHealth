// What the device says over Bluetooth LE. docs/ECG_BLE.md is the reference; the app reads it in core/ecgBle.ts.
// Change one, change the other, and bump OH_PROTOCOL.
#pragma once
#include <stdint.h>

#define OH_PROTOCOL 1

// Standard services, so any app or watch that reads a chest strap gets the pulse
#define OH_UUID_HRS "180D"        // Heart Rate
#define OH_UUID_HRM "2A37"        //   Heart Rate Measurement (notify): pulse, sensor contact, RR
#define OH_UUID_BSL "2A38"        //   Body Sensor Location (read): 1, chest
#define OH_UUID_BAS "180F"        // Battery (only when the board measures it)
#define OH_UUID_BATTERY "2A19"    //   Battery Level (read, notify): 0-100
#define OH_UUID_DIS "180A"        // Device Information
#define OH_UUID_MANUFACTURER "2A29"
#define OH_UUID_MODEL "2A24"
#define OH_UUID_FIRMWARE "2A26"

// openHealth ECG service: the trace itself
#define OH_UUID_ECG "efef0001-9b23-4ec0-afdc-55157cb87819"
#define OH_UUID_INFO "efef0002-9b23-4ec0-afdc-55157cb87819"     // read: JSON, what the trace means
#define OH_UUID_CONTROL "efef0003-9b23-4ec0-afdc-55157cb87819"  // write: commands below
#define OH_UUID_STATUS "efef0004-9b23-4ec0-afdc-55157cb87819"   // read, notify: struct OhStatus
#define OH_UUID_DATA "efef0005-9b23-4ec0-afdc-55157cb87819"     // notify: data packets

// Control: the first byte is the command, the rest little endian
enum OhCommand : uint8_t {
  OH_CMD_START = 0x01,        // [u16 seconds]: record a strip; no value = the configured length, 0 = until STOP
  OH_CMD_STOP = 0x02,         // end the strip now (its last packet carries OH_DATA_LAST)
  OH_CMD_SET_HZ = 0x10,       // u16: 250 or 500, kept
  OH_CMD_SET_SECONDS = 0x11,  // u16: 10-600, the length START uses, kept
  OH_CMD_SET_NAME = 0x12,     // utf-8, 1-20 bytes: the name it advertises, kept, from the next start
  OH_CMD_SET_SLEEP = 0x13,    // u16: seconds without a phone before it sleeps, 10-3600, or 0 for never; kept
  OH_CMD_RESTART = 0x20,      // restart the device
  OH_CMD_RESET = 0x7F,        // forget the settings and restart
};

// Answer to the last command, in OhStatus.result
enum OhResult : uint8_t {
  OH_OK = 0,
  OH_UNKNOWN_COMMAND = 1,
  OH_BAD_VALUE = 2,
  OH_BUSY = 3,                // not while recording
};

enum OhState : uint8_t { OH_IDLE = 0, OH_RECORDING = 1 };

#define OH_STATUS_LEAD_OFF 0x01      // an electrode is off right now
#define OH_STATUS_HAS_BATTERY 0x02   // battery is a real reading

// Status characteristic, 8 bytes, little endian. Notified on every change and after each command.
struct __attribute__((packed)) OhStatus {
  uint8_t state;      // OhState
  uint8_t flags;      // OH_STATUS_*
  uint8_t battery;    // 0-100, 0xFF if not measured
  uint8_t result;     // OhResult of the last command
  uint16_t hz;        // sampling rate
  uint16_t seconds;   // configured strip length
};

// Data packet: a 4-byte header, then count int16 samples (millivolts at the ADC; the info's unitUv makes them
// microvolts at the skin). seq starts at 0 with each strip and goes up by one per packet: a missing number is a lost
// packet. A strip ends with a packet with OH_DATA_LAST, which can be empty.
#define OH_DATA_LEAD_OFF 0x01   // an electrode was off during this packet
#define OH_DATA_FIRST 0x02      // the strip's first packet
#define OH_DATA_LAST 0x04       // the strip's last packet
#define OH_DATA_OVERFLOW 0x08   // the device dropped samples before this packet (it couldn't send them in time)
#define OH_DATA_HEADER 4
#define OH_DATA_MAX_SAMPLES 120 // with a 247-byte MTU; fewer with a smaller one

struct __attribute__((packed)) OhDataHeader {
  uint16_t seq;
  uint8_t flags;
  uint8_t count;
};
