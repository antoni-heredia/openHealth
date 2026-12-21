# openHealth

The self-hosted hub of your health: weight and body composition, blood pressure, resting heart rate and oxygen
saturation, an ECG of your own making later, and, once linked, your training from
[openGym](https://github.com/DuarteSantos8/openGym), your runs from openRunning and your food from
[openNutrition](https://github.com/DuarteSantos8/openNutrition), all on one screen.

**Status: early development (v0.1).** Accounts, the profile and typed-in readings work, with the weight trend and
the blood-pressure categories. The phone app (Bluetooth scale and monitor, Health Connect), the sister apps and the
ECG come next: [ROADMAP.md](ROADMAP.md).

openHealth **centralises and does not duplicate**: each app keeps its own data and openHealth reads it. It owns only
what no other app keeps (body readings, ECG) and, later, the one account you sign in to every app with.

> openHealth is not a medical device. It shows your readings and the published thresholds next to them; what they
> mean for you is for your doctor to say.

## Sharing a chart

Any chart as an image, story or square, dark or light (test data):

<p><img src="docs/images/share-fat-story.png" width="240" alt="Body fat over three months, as a story"> <img src="docs/images/share-pressure-square.png" width="320" alt="Blood pressure over a month, square and light"></p>

## Run it

```sh
cp .env.example .env     # set ORIGIN before anyone signs up: passkeys are bound to it
docker compose up -d --build
docker compose logs api  # the invite code for the first account (also in data/first-invite)
```

More in [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). How the readings are interpreted, with sources:
[docs/HEALTH.md](docs/HEALTH.md).

## Licence

AGPL-3.0-or-later. The account code comes from openGym (Copyright (C) 2026 Duarte Santos, AGPL-3.0) through
openRunning: [NOTICE.md](NOTICE.md).
