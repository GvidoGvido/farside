# Farside

**Earth, sky and space in one view, with an AI guide that runs on your device.**

Stand anywhere on Earth in photo-real 3D, see the real sky over it, ask about anything you can see, walk to it, and step off the planet into 3D space. The guide is Gemini: **Gemini Nano on the device first** (private, free, and working with no signal), **Gemini in the cloud** when the device has no model. It's built with **Firebase AI Logic hybrid inference** for the #BuildHybridAI hackathon.

**Try it:** https://farside-c6165.web.app (desktop Chrome with Gemini Nano for on-device answers; any browser for the cloud path) · **Demo video:** _(YouTube link)_

## What it does

- **Where you stand, in 3D.** Google's photo-real 3D around you (or an open-data world built from OpenStreetMap and terrain when offline). Every peak, town and landmark is named where it really is on your horizon, and hidden when a hill or a building is in the way.
- **The real sky over it.** 42,000 stars, the planets, the Moon, satellites from their live orbits, the Milky Way, the weather's clouds from the forecast, all computed for your place and time and checked against NASA JPL Horizons.
- **Ask about anything.** "Where is the Basilica di San Pietro?", "Who designed the dome?", "Where is Saturn?". The guide turns you to it, opens a card with live facts, and answers in the language you asked in.
- **The map.** Zoom out and you rise from where you stand to a map of the place (it works offline once the place is saved). Ask it questions: "Is there a church nearby?", "Bring mich zu einem Aussichtspunkt mit Blick auf die Altstadt".
- **Walking navigation.** Routes are worked out **on the device, offline**, from the saved streets and footpaths (with climb, from the terrain). Gemini picks the place and explains the walk ("38 min, 15 m up, past the Franciscan monastery…"). The route is laid on the ground in 3D, by Google's own 3D view or on the free terrain, and the walk follows your GPS.
- **Space.** Step off the Earth: fly to Saturn, Jupiter and Mars, out among the nearest stars at their measured distances, look back at the Sun, see 200,000 years of star motion, and the Big Bang's glow.

## Hybrid AI with Firebase AI Logic

`src/ai/guide.ts` creates every model with `InferenceMode.PREFER_ON_DEVICE`:

- **On the device:** Gemini Nano through Chrome's Prompt API. This is private and free, and works offline once the model is downloaded. Answers are labelled *On-device*.
- **In the cloud:** where Nano isn't available (phones, other browsers, or before the model has downloaded), the same prompts run on Gemini through Firebase AI Logic, protected by **App Check** (reCAPTCHA Enterprise). Answers are labelled *Cloud*.
- **No model at all** (offline and no Nano): the sky engine and map data still answer the common questions.

The AI never makes up the facts. Code works them out (positions, rise times, distances, routes, the nearest and highest of each kind), and the model puts them into words:

- **Understanding:** a structured action (JSON schema) on-device when the rules can't read the question.
- **Facts:** computed by the sky engine, the map, or the router.
- **Wording:** streamed, in the question's language. Nano officially supports English, Spanish, Japanese, German and French.
- **Checked:** `src/ai/verify.ts` holds every answer to its facts. Each number must be one the facts give, "nearest / furthest / highest" must be true, and the place must be the kind asked for, in all five languages. A wrong answer goes back once with the correction; failing that, the guide states the true fact itself.

Offline: a service worker keeps the app, and "Save this place" keeps the place's terrain, streets, buildings, names and a week of weather. With Gemini Nano, the guide, the map questions and walking directions all work with the network cut. This was tested on a production build: reload offline, ask in German, get the route.

**Android:** no phone browser offers Gemini Nano, so the `android-app` branch wraps Farside in a native app (Capacitor). Its plugin runs Gemini Nano through **ML Kit's GenAI Prompt API** (Android AICore) and presents it to the web code as Chrome's `LanguageModel`, so Firebase AI Logic's on-device path works unchanged on supported phones (Pixel 9/10, Galaxy S26 and similar).

## Built for the hackathon

Farside was started on **20 November 2026**. On the first day it took over the 3D universe from my earlier WebXR project *Parallax*: the sky and space renderer, deep time, the time-lapse, the 3D models, the sound and voice, the phone camera view, and their textures and data. Parallax itself is unchanged.

Built during the submission window (20–30 November):

- The AI guide (hybrid Firebase AI Logic, structured actions, grounded answers, answer checking, languages).
- The sky engine (Astronomy Engine, held to JPL Horizons).
- The whole Earth layer:
  - Google's photo-real 3D composited with the real sky.
  - The open-data world (terrain, OpenStreetMap buildings and names).
  - Weather and clouds from the forecast.
  - Offline saving and the service worker.
- The app shell and object cards.
- The map and offline walking navigation.
- The phone layout.
- The Android app.

The git history shows the work day by day.

## Run it

```sh
npm install
npm run dev          # https://localhost:5179
npm test             # 240 tests
npm run build        # production build with the offline service worker
```

Firebase config is in `src/firebase-config.ts`. For local development with App Check, put a debug token in `.env.local` as `VITE_APPCHECK_DEBUG_TOKEN=…`. Gemini Nano needs desktop Chrome with the on-device model available (see Chrome's built-in AI docs).

Android (on the `android-app` branch): `npx vite build && npx cap sync android && cd android && ./gradlew assembleDebug`.

## Data and credits

- **Sky and space:** HYG star catalogue v4.1, NASA Exoplanet Archive, JPL Horizons, CelesTrak (satellites), ESA/Planck (CMB map).
- **Map and ground:** Google Maps Platform (3D Maps), OpenStreetMap contributors via OpenFreeMap, Mapzen terrain (AWS Open Data), Overture Maps buildings, Poly Haven (CC0).
- **Weather:** Open-Meteo.
- **Place search:** GeoNames via Open-Meteo, Photon (komoot).

Google's 3D content is never cached or stored, as Google's terms require; offline, the open-data world is shown instead.

## Licence

Farside's source code is licensed under the [Apache License 2.0](LICENSE). Third-party data, assets and services keep their own licences: see [NOTICE](NOTICE).
