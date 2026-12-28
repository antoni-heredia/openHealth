// Line icons on a 24 px grid, 2 px strokes, drawn for openRunning and openHealth.

import type { ReactNode } from 'react'

const I = ({ children, fill = false }: { children: ReactNode; fill?: boolean }) => (
  <svg viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)

export const Icon = {
  home: () => <I><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9v11h5v-6h4v6h5V9" /></I>,
  train: () => <I><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M3 9h18M8 2v4M16 2v4M7.5 13.5h3M7.5 17h6" /></I>,
  activity: () => <I><path d="M3 12h4l3-8 4 16 3-8h4" /></I>,
  user: () => <I><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></I>,
  plus: () => <I><path d="M12 5v14M5 12h14" /></I>,
  back: () => <I><path d="M15 5l-7 7 7 7" /></I>,
  chevron: () => <I><path d="M9 5l7 7-7 7" /></I>,
  check: () => <I><path d="M5 12.5l4.5 4.5L19 7.5" /></I>,
  x: () => <I><path d="M6 6l12 12M18 6 6 18" /></I>,
  trash: () => <I><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></I>,
  qr: () => <I><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h3v3h-3zM20 14v6h-3M14 20h.01" /></I>,
  music: () => <I><path d="M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM19 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z" /></I>,
  minus: () => <I><path d="M5 12h14" /></I>,
  search: () => <I><path d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16 16l4 4" /></I>,
  crown: () => <I><path d="M4 18h16M5 18l-1-10 5 4 3-6 3 6 5-4-1 10" /></I>,
  list: () => <I><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></I>,
  copy: () => <I><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></I>,
  edit: () => <I><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="M13.5 6.5l4 4" /></I>,
  clock: () => <I><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></I>,
  route: () => <I><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" /><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5" /></I>,
  heart: () => <I fill><path d="M12 21s-7.5-4.6-9.6-9.3C1 8.5 2.8 4.8 6.4 4.5 8.6 4.3 10.4 5.5 12 7.6c1.6-2.1 3.4-3.3 5.6-3.1 3.6.3 5.4 4 4 7.2C19.5 16.4 12 21 12 21z" /></I>,
  repeat: () => <I><path d="M17 2l3 3-3 3" /><path d="M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3" /><path d="M20 13v2a4 4 0 0 1-4 4H4" /></I>,
  up: () => <I><path d="M6 15l6-6 6 6" /></I>,
  down: () => <I><path d="M6 9l6 6 6-6" /></I>,
  flame: () => <I><path d="M12 22c4 0 7-2.8 7-7 0-4.5-4-7-4.5-11-2.5 1.5-4 4-4 6.5C9 9 8 8 7.5 6.5 6 8.5 5 11 5 15c0 4.2 3 7 7 7z" /></I>,
  mountain: () => <I><path d="M2 20l7-12 4 6 3-4 6 10z" /></I>,
  bolt: () => <I><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></I>,
  walk: () => <I><circle cx="13" cy="4" r="2" /><path d="M9 21l2-6 3 3v4M7 12l2-4 4-1 3 4 3 1M11 15l1-5" /></I>,
  gauge: () => <I><path d="M4.5 17a8.5 8.5 0 1 1 15 0" /><path d="M12 13l4-4" /></I>,
  flag: () => <I><path d="M5 22V3M5 4h12l-2 4 2 4H5" /></I>,
  logout: () => <I><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11" /></I>,
  key: () => <I><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M14 9l2 2" /></I>,
  ticket: () => <I><path d="M3 8a2 2 0 0 0 0 4v4h18v-4a2 2 0 0 1 0-4V4H3z" /><path d="M13 4v16" strokeDasharray="2 3" /></I>,
  play: () => <I fill><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" /></I>,
  pause: () => <I fill><rect x="5.5" y="4" width="4.5" height="16" rx="1.5" /><rect x="14" y="4" width="4.5" height="16" rx="1.5" /></I>,
  stop: () => <I fill><rect x="5" y="5" width="14" height="14" rx="3" /></I>,
  bluetooth: () => <I><path d="M7 7l10 10-5 4V3l5 4L7 17" /></I>,
  speaker: () => <I><path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /></I>,
  vibrate: () => <I><rect x="8" y="3" width="8" height="18" rx="2" /><path d="M4 8v8M20 8v8M1.5 10v4M22.5 10v4" /></I>,
  server: () => <I><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></I>,
  health: () => <I><path d="M12 21s-7.5-4.6-9.6-9.3C1 8.5 2.8 4.8 6.4 4.5 8.6 4.3 10.4 5.5 12 7.6c1.6-2.1 3.4-3.3 5.6-3.1 3.6.3 5.4 4 4 7.2C19.5 16.4 12 21 12 21z" /><path d="M6.5 12h3l1.5-3 2 5 1.5-2h3" /></I>,
  location: () => <I><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" /><circle cx="12" cy="12" r="7.5" /></I>,
  map: () => <I><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4z" /><path d="M9 4v13.5M15 6.5V20" /></I>,
  numbers: () => <I><rect x="3" y="4" width="8" height="7" rx="2" /><rect x="13" y="4" width="8" height="7" rx="2" /><rect x="3" y="13" width="8" height="7" rx="2" /><rect x="13" y="13" width="8" height="7" rx="2" /></I>,
  share: () => <I><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" /></I>,
  image: () => <I><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-9 9" /></I>,
  scale: () => <I><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8 9a5.5 5.5 0 0 1 8 0l-2.5 3a2 2 0 0 0-3 0z" /></I>,
  pressure: () => <I><path d="M4.5 17a8.5 8.5 0 1 1 15 0" /><path d="M12 13l-3-4" /><path d="M8 20h8" /></I>,
  drop: () => <I><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" /></I>,
  band: () => <I><rect x="7" y="7" width="10" height="10" rx="3" /><path d="M9 7l.6-4h4.8l.6 4M9 17l.6 4h4.8l.6-4" /></I>,
  moon: () => <I><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></I>,
  alarm: () => <I><circle cx="12" cy="13" r="7.5" /><path d="M12 9v4l2.5 2M4 4.5 6.5 2.5M20 4.5l-2.5-2" /></I>,
  pulse: () => <I><path d="M2 12h5l2-5 4 10 2-5h7" /></I>,
  dumbbell: () => <I><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11" /></I>,
  bike: () => <I><circle cx="5.5" cy="16.5" r="3.5" /><circle cx="18.5" cy="16.5" r="3.5" /><path d="M5.5 16.5 9 9h6l3.5 7.5M9 9 12 16.5h-2M14 5h2.5l-1.5 4" /></I>,
  snow: () => <I><path d="M12 2v20M4 7l16 10M20 7 4 17M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5" /></I>,
  eye: () => <I><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></I>,
  eyeOff: () => <I><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.6M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" /></I>,
  download: () => <I><path d="M12 3v12M7.5 10.5 12 15l4.5-4.5" /><path d="M5 19h14" /></I>,
}

/** What a band measures. */
export const VITAL_ICONS = { hr: Icon.pulse, spo2: Icon.drop, hrv: Icon.activity, stress: Icon.gauge, temp: Icon.flame, bp_sys: Icon.pressure }
