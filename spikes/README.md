# Phase 0 spikes (throwaway branch, never merged)

- `s1-abc2svg.mjs`: Node. abc2svg 1.3.2 note times and boxes vs Groove Studio's arrays. Needs `../GrooveScribe-mobile` with its `node_modules`.
- `web/` + `run-browsers.mjs`: S2 Signalsmith timing and loop seams (OfflineAudioContext), S3 latency reporting, S4 sample decoding, in Playwright's Chromium, Firefox and WebKit.
  - `node spikes/run-browsers.mjs` runs them headless.
  - `node spikes/run-browsers.mjs --serve` serves the page at http://127.0.0.1:5199/ for manual runs in real browsers.
- `web/vendor/SignalsmithStretch.mjs` is signalsmith-stretch 1.3.2 (MIT). `web/samples/` holds 8 of Groove Studio's drum samples (GPL v2).

Results are written up in RESEARCH.md §7 on `main`.
