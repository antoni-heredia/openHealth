// LilyGO TTGO T-Display (ESP32, USB-C): a 1.14" ST7789 screen, a JST battery connector with its own charger.
//
//   left row:  G  G  21  22  17  2  15  13  12  G  G  3V     right row:  3V  36  37  38  39  32  33  25  26  27  G  5V
//
// The AD8232: the trace on 13, LO+ on 21 and LO- on 22 (left row), SDN on 27 (right row), 3V and G. 13 is ADC2, which
// works here because the firmware never starts Wi-Fi; not 12 (a strapping pin: high at reset, the board won't boot).
// On the first one built the right row's 36, 32, 25 and 26 didn't reach the chip (their solder joints), and the
// module's LO+/LO- gave nothing: the firmware also tells an electrode off by the trace held at a rail.
// Taken by the board: the screen (4, 5, 16, 18, 19, 23), the battery (34, enabled by 14), the buttons (0 and 35).
#pragma once

#define OH_BOARD_NAME "lilygo-t-display"

#define OH_PIN_ECG 13        // AD8232 OUTPUT (ADC2_CH4)
#define OH_PIN_LO_PLUS 21    // AD8232 LO+
#define OH_PIN_LO_MINUS 22   // AD8232 LO-
#define OH_PIN_SDN 27        // AD8232 SDN
#define OH_PIN_BATTERY 34    // the board's own divider (100k/100k) on the battery connector
#define OH_PIN_BATTERY_ENABLE 14  // high turns that divider on
#define OH_BATTERY_DIVIDER 2.0f
#define OH_PIN_LED -1
#define OH_LED_ACTIVE_LOW 0
#define OH_PIN_BUTTON 35     // lights the screen up again
#define OH_PIN_WAKE 35       // wakes it from sleep (pressed = low); every board also wakes with its reset button

#define OH_DISPLAY_ST7789 1  // the screen; its pins are in platformio.ini, for TFT_eSPI

#define OH_ECG_GAIN 1100.0f
