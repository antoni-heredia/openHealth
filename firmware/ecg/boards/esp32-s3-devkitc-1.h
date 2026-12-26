// Espressif ESP32-S3-DevKitC-1. ADC1 is GPIO1-10; its LED is an RGB one (WS2812) on GPIO48, not used.
#pragma once

#define OH_BOARD_NAME "esp32-s3-devkitc-1"

#define OH_PIN_ECG 1         // ADC1_CH0
#define OH_PIN_LO_PLUS 5
#define OH_PIN_LO_MINUS 6
#define OH_PIN_SDN 7
#define OH_PIN_BATTERY 2     // ADC1_CH1
#define OH_BATTERY_DIVIDER 2.0f
#define OH_PIN_LED -1
#define OH_LED_ACTIVE_LOW 0

#define OH_ECG_GAIN 1100.0f
