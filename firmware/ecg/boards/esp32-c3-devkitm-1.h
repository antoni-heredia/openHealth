// Espressif ESP32-C3-DevKitM-1. Same pins as the SuperMini; its LED is an RGB one (WS2812) on GPIO8, not used.
#pragma once

#define OH_BOARD_NAME "esp32-c3-devkitm-1"

#define OH_PIN_ECG 0         // ADC1_CH0
#define OH_PIN_LO_PLUS 6
#define OH_PIN_LO_MINUS 7
#define OH_PIN_SDN 10
#define OH_PIN_BATTERY 3     // ADC1_CH3
#define OH_BATTERY_DIVIDER 2.0f
#define OH_PIN_LED -1
#define OH_LED_ACTIVE_LOW 0

#define OH_ECG_GAIN 1100.0f
