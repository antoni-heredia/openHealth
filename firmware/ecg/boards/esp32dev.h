// The classic ESP32 DevKit (ESP32-WROOM-32, "esp32dev"). ADC1 is GPIO32-39; 34-39 are inputs only.
#pragma once

#define OH_BOARD_NAME "esp32dev"

#define OH_PIN_ECG 36        // VP, ADC1_CH0
#define OH_PIN_LO_PLUS 32
#define OH_PIN_LO_MINUS 33
#define OH_PIN_SDN 25
#define OH_PIN_BATTERY 35    // ADC1_CH7
#define OH_BATTERY_DIVIDER 2.0f
#define OH_PIN_LED 2
#define OH_LED_ACTIVE_LOW 0

#define OH_ECG_GAIN 1100.0f
