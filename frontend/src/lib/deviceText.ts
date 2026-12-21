// What the device sheets say (views/Devices.tsx), by code: plain text, so the locale test can read it.

import type { MonitorEvent } from './native.ts'

export const BLUETOOTH_PROBLEMS: Record<string, string> = {
  permission: 'openHealth needs the Nearby devices permission to hear the scale and the monitor.',
  off: 'Turn Bluetooth on.',
  none: 'This phone has no Bluetooth.',
}

export const PHASES: Record<MonitorEvent['phase'], string> = {
  searching: 'Looking for the monitor: press its Bluetooth or memory button, or take a reading.',
  connecting: 'Connecting…',
  connected: 'Connected. Asking for the readings…',
  pairing: 'Accept the pairing request on the phone (the PIN, if it asks, is on the monitor or in its manual).',
  reading: 'Receiving the readings…',
  record: 'Receiving the readings…',
  done: 'Done',
  failed: 'It did not work',
}

export const MONITOR_PROBLEMS: Record<string, string> = {
  'not-found': 'The monitor was not found. Press its Bluetooth button and try again near the phone.',
  'nothing-sent': 'The monitor sent nothing: its memory may be empty. Take a reading and try again.',
  'not-a-monitor': 'That device is not a standard blood-pressure monitor.',
  'not-paired': 'The pairing was not accepted.',
  refused: 'The monitor refused the connection.',
}
