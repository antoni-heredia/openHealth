// ESP32-C3 SuperMini (TENSTAR ROBOT and the like): 22 x 18 mm, native USB, no battery charger on the board.
//
//   left row:  5V  G  3.3  4  3  2  1  0        right row:  5  6  7  8  9  10  20  21
//
// Kept free: GPIO2/8/9 are strapping pins (8 is the blue LED, 9 the BOOT button), 20/21 are the UART.
// Only GPIO0-4 have ADC1, the one that works with the radio on: the trace and the battery go there.
#pragma once

#define OH_BOARD_NAME "esp32-c3-supermini"

#define OH_PIN_ECG 0         // AD8232 OUTPUT (ADC1_CH0)
#define OH_PIN_LO_PLUS 6     // AD8232 LO+, high when the electrode is off; -1 if not wired
#define OH_PIN_LO_MINUS 7    // AD8232 LO-
#define OH_PIN_SDN 10        // AD8232 SDN, low shuts it down; -1 if tied to 3.3 V
#define OH_PIN_BATTERY 3     // battery through a 100k/100k divider (ADC1_CH3); -1 if not wired
#define OH_BATTERY_DIVIDER 2.0f
#define OH_PIN_LED 8         // the board's blue LED
#define OH_LED_ACTIVE_LOW 1

// The usual AD8232 modules (the SparkFun "Single Lead Heart Rate Monitor" and its copies): gain 1100
#define OH_ECG_GAIN 1100.0f
