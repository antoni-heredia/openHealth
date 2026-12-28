# openHealth

The self-hosted hub of your health: weight and body composition, blood pressure, resting heart rate and oxygen
saturation, an ECG of your own making later, and, once linked, your training from
[openGym](https://github.com/DuarteSantos8/openGym), your runs from openRunning and your food from
[openNutrition](https://github.com/DuarteSantos8/openNutrition), all on one screen.

**Status: v0.3 released, v0.4 in betas.** The web, the Android app (a Bluetooth scale, blood-pressure monitor, ECG and
bands, and Health Connect, workouts included), lab tests and openGym's weigh-ins work; what comes next is in
[ROADMAP.md](ROADMAP.md).

openHealth **centralises and does not duplicate**: each app keeps its own data and openHealth reads it. It owns only
what no other app keeps (body readings, ECG) and, later, the one account you sign in to every app with.

> openHealth is not a medical device. It shows your readings and the published thresholds next to them; what they
> mean for you is for your doctor to say.

## Today, as you want it

The latest of everything, each thing in its own colour, on the phone and on the web. You choose which cards show and in what
order (test data):

<p><img src="docs/images/today-phone.png" width="220" alt="Today on the phone, dark: sleep, activity, heart rate, oxygen and weight"> <img src="docs/images/today-web.png" width="580" alt="The same on the web, light, with the sections at the side"></p>

## Sharing a chart

Any chart as an image: five templates, also over a photo or see-through, story, 4:5 or square, with the colours and the things on
it that you choose (test data):

<p><img src="docs/images/share-fat-story.png" width="190" alt="Body fat over three months, as a story"> <img src="docs/images/share-sleep-story.png" width="190" alt="A night by its stages, painted in the colour of sleep"> <img src="docs/images/share-steps-list.png" width="190" alt="The steps of each day, as a list"> <img src="docs/images/share-pressure-square.png" width="190" alt="Blood pressure over a month, square and light"></p>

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
