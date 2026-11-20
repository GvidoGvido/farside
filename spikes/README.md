# Spikes

Small experiments that proved a risky assumption before the app was built on it.

## offline: on-device answers with no network (passed, 2026-11-20)

`spikes/offline/` uses a placeholder Firebase config and `InferenceMode.ONLY_ON_DEVICE`, so it needs neither a real
project, App Check nor the network. In Chrome 158 on a MacBook Pro (M2 Pro, 32 GB), after downloading Gemini Nano:

```
✓ online  · on_device · 2399 ms   Saturn appears as a bright star to the naked eye because it's the second brightest
                                   object in our sky after Venus, …          ← wrong: Jupiter, usually Mars and Sirius are brighter
✓ OFFLINE · on_device · 1856 ms   The brightest star in the night sky is Sirius, …
```

Two findings:
1. On-device inference through Firebase AI Logic works with the network switched off. (In SDK 13.2.0 the on-device
   path calls Chrome's Prompt API directly; App Check and the network are only touched on the cloud path.)
2. A small model on its own states wrong facts with confidence. Farside therefore computes every fact (positions,
   brightness, times) itself and only asks the model to put those facts into words.

## hybrid: first cloud answer through the real project (passed, 2026-11-20)

`spikes/hybrid/` sends one request `ONLY_IN_CLOUD` and one `PREFER_ON_DEVICE` through the Farside project with App Check
(reCAPTCHA Enterprise, debug token in development). In a browser without Gemini Nano both answer `in_cloud`.

## Automation note

Playwright's default Chrome flags disable the component updater and `OptimizationHints`, which is how Chrome downloads
Gemini Nano. `offline/probe.cjs` removes them; even so the model download stalls under automation, so the model is
downloaded once in a normal Chrome profile.
