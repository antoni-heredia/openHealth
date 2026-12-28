# Third-party notices

openHealth — Copyright (C) 2026 Toni Heredia (@antoni-heredia) and contributors.
openHealth's own code is licensed under the **GNU AGPL v3.0** (see [LICENSE](LICENSE)).

## openGym and openRunning

The accounts (sessions, passkeys, passwords, invites, recovery codes, admin, phone pairing), the HTTP helpers, the
web container and the look come from [openRunning](https://github.com/antoni-heredia/openRunning), which ported them
from [openGym](https://github.com/DuarteSantos8/openGym), Copyright (C) 2026 Duarte Santos, AGPL v3.0. Files copied
or adapted say so in their header. The images to share (`frontend/src/lib/shareCard.ts`, `shareColors.ts`, `sharePhoto.ts`,
`components/ShareSheet.tsx`) follow openGym's frontend/src/lib/share-card.js and components/ShareWorkout.jsx: the templates,
the sizes and their free edges, what can be switched off, the colours to pick, and placing a photo behind.

## openScale

The body-composition formulas of Xiaomi's scales (`core/body.ts`) follow openScale's MiScaleLib.java, and the layout
of the scales' advertisements (`core/xiaomi.ts`) its BluetoothMiScale2.java: [openScale](https://github.com/oliexdev/openScale),
Copyright (C) openScale contributors, GPL-3.0-or-later, which may be combined with AGPL-3.0 code (section 13 of each).

## Gadgetbridge

How the Yawell bands and rings talk (`core/bands/yawell.ts`: the H59 band and the Colmi and Yawell rings) is ported from
[Gadgetbridge](https://codeberg.org/Freeyourgadget/Gadgetbridge), Copyright (C) 2024-2026 Arjan Schrijver, Thomas Kuehne,
José Rebelo and the Gadgetbridge contributors, AGPL-3.0-or-later. So is GloryFit's (`core/bands/gloryfit.ts`), Copyright (C)
2025-2026 José Rebelo and the Gadgetbridge contributors, with what its pull request #7666, by MPJ31, found of the H59 Ultra.

What those do not have of GloryFit's (heart rate variability, stress, blood pressure, measuring there and then, the lists of what a band can do)
was learnt by looking at what its maker's app sends and expects, only to talk to the band; none of its code is here. Some of
those bytes had been published before by others who looked at watches of the family, among them
[air5-smartwatch-reverse-engineering](https://github.com/WalterSolorzano/air5-smartwatch-reverse-engineering) (MIT).

## MuscleMap

The body outline of the body-composition figure (`frontend/src/lib/bodyOutline.ts`) is the front view of
[MuscleMap](https://github.com/melihcolpan/MuscleMap) by Melih Colpan, as openGym converted it
(`frontend/src/lib/body-paths.js`), used under the MIT License:

```
MIT License

Copyright (c) 2026 Melih Colpan

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## MIT-BIH Arrhythmia Database

The ECG tests (`core/ecg.test.ts`) use 30 s excerpts of records 100, 105 and 119 with their beat annotations
(`core/fixtures/mitdb/`), from PhysioNet under the Open Data Commons Attribution License v1.0:

- Moody GB, Mark RG. The impact of the MIT-BIH Arrhythmia Database. IEEE Eng in Med and Biol 20(3):45-50 (2001).
- Goldberger A, et al. PhysioBank, PhysioToolkit, and PhysioNet: Components of a new research resource for complex
  physiologic signals. Circulation 101(23):e215–e220 (2000).

## Dependencies

@simplewebauthn/server and @simplewebauthn/browser (MIT), React (MIT), Vite (MIT), Capacitor (MIT),
qrcode-generator (MIT), AndroidX Health Connect client (Apache-2.0).
