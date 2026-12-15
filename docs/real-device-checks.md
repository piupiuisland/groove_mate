# Real-device checks (Phase 2)

The automated tests run headless, on fake audio devices. They show that every sound is
*scheduled* in the right place (the 97.3 BPM test track stays within 2 ms over 3 minutes),
but not what a real output does with it. These checks cover what only real speakers,
headphones and ears can tell (PLAN.md Phase 2; RESEARCH.md §7, spikes S2–S4).

**Status (2026-12-15): done by ear.** The Seven Nation Army example sounded in time on a real
device. The measured checks (3, and the numbers of 4) were
skipped: tapping B is too hard to tell apart by ear. So `SUBTRACT_BASE_LATENCY` stays as it is
after S3, and a device that sounds off is corrected with `audioOffsetMs`. The steps below are
kept for anyone who wants to measure a device.

Run them in **Chrome, Firefox and Safari on macOS**, each with **the built-in speakers** and
with **Bluetooth headphones**: six runs. About 10 minutes each.

## Before you start

```sh
npm run build && npm run preview          # http://localhost:4173/groove_mate/
node scripts/click-track.ts               # writes click-97.3.wav (97.3 BPM, bar 1 at 1.234 s, 3 min)
```

The click track's first beat of each bar is higher (1.5 kHz) than the other beats (1 kHz).

1. Open the app, import `examples/basic-rock-beat.json`, open it, then **Setup**.
2. Add `click-97.3.wav` as the recording.
3. Type **97.3** as Original BPM and **1.234** as First downbeat.

## The checks

| # | What to do | Expected | Spike |
|---|---|---|---|
| 1 | **Preview with click** at bar 1, then bar 8. (The example has 8 bars; the drift over 3 minutes is checked by the tests.) | The app's click and the track's click sound as **one** click: no flam, no echo. | single clock |
| 2 | Watch the waveform's playhead while it plays. | It crosses each bar line as the accented click sounds. A steady lag means the reported output latency is wrong. | S3 |
| 3 | Play **From the start** and tap **B** on the first accented click (bar 1). Repeat 5 times and write down each First downbeat value; then type 1.234 again. | The average is within **±20 ms of 1.234**. Consistently late by the same amount: the latency the browser reports is too small. Consistently early: too large. | S3 |
| 4 | In the console: `grooveMateAudio()`. Copy `outputLatency`, `baseLatency`, `latencyUsed`, `samples` and `recording`. | `samples` says `ogg` or `mp3`, 26 loaded (Safari: either is fine, but it must load). `recording` starts with `stretch`. | S3, S4 |
| 5 | Tap **T** along with the clicks, 16 times. | About 97 BPM (±1). | — |
| 6 | Turn **Drums** on in the Score view, Recording on, and play. | Drums, click and track together; no crackles or dropouts. The console shows no "late hits dropped". | S2 |
| 7 | Score view: click bar 2, Shift+click bar 3 (**Loop 2–3**), Count-in **Off**, and play for four passes; then Gap **1 s**, four more. Repeat at 75%. | At each seam the accented click of bar 2 comes exactly on time: no flam, no gap, no click of bar 4. In the gap, silence; after it, the first click at full level. Mainly for **Firefox** (the offline seam tests can't run there). | S2 |

## What to send back

For each run (browser × output), the numbers from checks 3 and 4, and anything that sounded
wrong:

```
Browser / output: Safari / AirPods Pro
3. B taps: 1.251 1.262 1.248 1.255 1.259  (avg 1.255 → 21 ms late)
4. outputLatency 0.163, baseLatency 0.005, samples "mp3, 26 loaded", recording "stretch, …"
Notes: …
```

These settle two open decisions:

- whether the heard time subtracts `baseLatency` as well as `outputLatency`. This is
  `SUBTRACT_BASE_LATENCY` in `src/core/audio/output.ts` (ARCHITECTURE.md §4.4). Check 3 shows
  which is closer;
- how large the per-device audio offset calibration (`audioOffsetMs`, DATA_FORMAT §3.5) has to
  be, mainly for Bluetooth.
