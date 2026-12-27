# Groove Mate: research findings

Status: **reviewed**. §7 adds the Phase 0 spike results.
Date: 2026-12-13.

These are findings from the reference repositories, read before designing Groove Mate. Every repo was
shallow-cloned and read only. Nothing from them was installed, built or run. The one exception was
Groove Studio's own pure song and library functions, run under Node to produce the example in §4.2.

| Repo | Commit read | License |
|---|---|---|
| [pjdoland/openvoicing](https://github.com/pjdoland/openvoicing) | `14fdab7` (2026-07-26) | MIT |
| [CoderLine/alphaTab](https://github.com/CoderLine/alphaTab) | `f7c2ebc` (2026-12-12), alphaTab 1.10 / alphaSynth 2 | MPL-2.0 |
| [katspaugh/wavesurfer.js](https://github.com/katspaugh/wavesurfer.js) | `59a48f4` (2026-12-09), **v8.1.2** | BSD-3-Clause |
| Groove Studio (`piupiuisland/GrooveScribe-mobile`, local `../GrooveScribe-mobile`) | `7931695` (2026-12-12) | GPL v2 |
| [Gerschwin/steminize](https://github.com/Gerschwin/steminize) | `22b57d6` (2026-10-11), v0.9.4 | MIT |
| [paulrosen/abcjs](https://github.com/paulrosen/abcjs) | `dfdc223` (2026-11-18), v6.7.3 | MIT |
| [opensheetmusicdisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay) | `3bfed9f` (2026-12-02), v3.0.0 | BSD-3-Clause |

Tags:
- **[inf]** marks an inference from reading the code, not a verified fact.
- **[K]** marks prior knowledge that was not re-checked.

All paths are relative to the repo they belong to.

---

## 0. Summary of conclusions

1. **Groove Studio's data is a Groove Scribe query string.** That is the compatibility contract, not the note arrays.
   - A song is parts × blocks, and every block holds a query string.
   - Groove Mate must parse and emit those strings losslessly, and apply the same validation as `normalizeSong`.
2. **Keep the abc2svg 1.3.2 build vendored in Groove Studio.** It is GPL-2-only, matches the ABC dialect Groove Studio generates, and has the hooks needed for sync:
   - `anno_start`/`anno_stop` give source offsets plus bounding boxes;
   - `get_abcmodel` gives the parsed, time-sorted symbol list.
   - Modern abc2svg (npm 1.22.x) is **LGPL-3.0** and can't be combined with GPL-2-only code. It is also marked deprecated on npm.
3. **Repeats need two time axes: written and played** (alphaTab, OSMD, steminize all do this). Sync points should be anchored to a *musical position in the played sequence*, so they survive score edits:
   - alphaTab stores `(barIndex, occurrence, positionInBar, ms)`;
   - OpenVoicing stores raw ticks and has to delete its sync data whenever the score changes.
4. **Score time ↔ recording time is a piecewise-linear map** over sorted anchors, searched by binary search. Fixed BPM sync is just the two-anchor case (offset plus slope). All three sync references converge on this.
5. **Use one clock.** Playing the recording through Web Audio with **Signalsmith Stretch** (MIT) gives that:
   - `schedule({output: ctxTime, input, rate})` pins the recording to `AudioContext` time.
   - Drum samples, clicks and the cursor can then be computed from the same clock.
   - Neither OpenVoicing's 50 ms `setInterval` poll nor abcjs's wall-clock `TimingCallbacks` can do this.
6. **Write our own canvas waveform rather than depend on WaveSurfer.** WaveSurfer is built around owning a media element. The features we need most aren't in it: a bar grid from variable-tempo anchors, snapping, and sample-accurate loops.
7. **No reference project is worth forking.** OpenVoicing is the closest in spirit, but it is React, alphaTab-based, and has a 4,000-line `App.tsx` with no state machine. We take patterns and small algorithms, not code.

---

## 1. OpenVoicing (MIT)

A pnpm monorepo. It is a **React 19** app (not Svelte), renders with **alphaTab**, and counts score time in MIDI ticks at PPQ 960.

### 1.1 Architecture
- **Packages:** they export TS source directly (`"exports": { ".": "./src/index.ts" }`). Dependency direction:
  - `packages/score-model` → `fast-xml-parser`, `fflate` (no DOM)
  - `packages/player` → `score-model`, `@coderline/alphatab`
  - `packages/audio-engine` → `signalsmith-stretch` only (does not depend on score-model)
  - `packages/bundle` → `score-model`, `fflate` (+ CLI `bin/ovb.mjs`)
  - `apps/web` → all of the above + React (Vite 8, `vite-plugin-pwa`)
- **Framework independence:** core classes have typed emitters whose `on()` returns an unsubscribe function, for example `TypedEmitter<E>` in `packages/audio-engine/src/media-player.ts`. That pattern maps directly onto Svelte stores and `$effect` cleanup.
- **"Two clocks"** (`docs/architecture.md`): score time in ticks and media time in seconds, converted by the sync map.
- **Anti-pattern:** `apps/web/src/App.tsx` is 3,999 lines with ~73 `useState` calls, `useRef` mirrors to dodge stale closures, and echo-suppression flags (`applyingLoopRef`). There is no store and no state machine.

### 1.2 Score model and renderer abstraction
- **Score model:**
  - `packages/score-model/src/types.ts` (v0) and `src/v1/types.ts` (`interface ScoreV1`, line 363, `SCORE_V1_VERSION = 1`, with repeats and endings).
  - `src/ids.ts`: `newId(prefix)`, `withIdGenerator`, `sequentialIdGenerator()`. **Deterministic ids on re-import** keep id-keyed data valid after reopening a score.
- **`class Player`** (`packages/player/src/player.ts:66`) hides alphaTab: "consumers must not depend on alphaTab types so the engine stays swappable".
  - Events `PlayerEvents` (line 43): `scoreLoaded`, `playerStateChanged`, `positionChanged(currentSeconds,totalSeconds)`, `beatClicked(tick, BeatLocation)`, …
  - Methods: `renderV1`, `playFromTick`, `setPlaybackRange`, `setLooping`, `setMetronome`, `setCountIn`, `barTicks`, `cursorTick`, `barIndexAtTick`, `scrollBarIntoView`, `setLoopMarkers`, `elementAtPosition`.
- **Re-render on every edit:** `packages/player/src/alphatab-adapter.ts` `toAlphaTabScore(doc)` rebuilds the whole alphaTab score after each edit. The model is the source of truth and alphaTab is a rebuildable render target.
- **Overlays** for the loop and selection are absolutely positioned DIVs placed from `boundsLookup` after `renderFinished`, one per staff system.
- **Page-turn style following:** `scrollBarIntoView` scrolls only when the bar has left the viewport, then places it 25% from the top.

### 1.3 Audio engine (`packages/audio-engine`)
- **`interface MediaPlayer`** (`src/media-player.ts:50`), all in seconds:
  - members `duration`, `position`, `playing`, `speed`, `availableSpeeds` (null = continuous), `play()`, `pause()`, `seek()`, `setLoopRegion()`;
  - events `stateChanged`, `positionChanged`, `looped`.
  - Implemented by `RecordingPlayer` and `YouTubePlayer`.
- **`RecordingPlayer`** (`src/recording-player.ts`): graph is `AudioContext → SignalsmithStretchNode → destination`.
  - `load(data: ArrayBuffer)` decodes in a **throwaway AudioContext**, keeps `Float32Array[]`, and sends them with `node.addBuffers()` on the first `play()`.
  - **Safari:** create the context and call `resume()` synchronously, *before any await* (comment at lines 182-185).
  - `applySchedule()` re-sends the *complete* state (`active, input, rate, semitones, loopStart, loopEnd`) on every change, because a scheduled change replaces later scheduled state.
- **Clock weakness:** the position is `node.inputTime`, polled by `setInterval` every `POSITION_INTERVAL_MS = 50`.
  - There is no `AudioContext.currentTime` extrapolation and no output-latency compensation. `latency()` exists but is unused.
  - Tap-sync timestamps use the last polled value, so they can be up to 50 ms stale. **[inf]**
- **Waveform peaks:** `src/waveform.ts` `computePeaks` / `computePeaksAsync`.
- **Onset auto-sync** (`src/onsets.ts`):
  - `detectOnsets(channels, sampleRate, {frame:1024, hop:512, sensitivity:1.5, minSeparation:0.05})` does energy flux with adaptive peak picking.
  - `alignBarsToOnsets(expectedTimes, onsets, duration)` handles a dense case (snap to the nearest onset) and a sparse case (grid search over scale 0.5–2.0).
- **Count-in clicks** come from a separate AudioContext and `setTimeout` (`App.tsx` `playClick` ~790, `startWithCountIn` ~1771), so they are not aligned to the audio clock.

### 1.4 Synchronization map
```ts
// packages/score-model/src/sync-points.ts
export interface SyncPoint { tick: number; timeSeconds: number }   // tick: PPQ 960, playback order
export function mediaTimeAtTick(points: SyncPoint[], tick: number): number;
export function tickAtMediaTime(points: SyncPoint[], timeSeconds: number): number;
```
- **Interpolation:**
  - `interpolate()` (lines 11-40) is piecewise linear in both directions.
  - Outside the anchors it **extrapolates along the nearest segment**; a single point gives a constant.
  - It sorts only when the input is out of order, and searches linearly.
- **Unused richer model:** `SyncAnchor {barIndex, tick, timeSeconds}` / `SyncMap {id, scoreId, recordingId, anchors}` in `src/types.ts` + `src/syncmap.ts`. Its comment says bar-relative anchors "survive re-layout and edits". The app doesn't use it (checked with grep).
- **Editing** (`apps/web/src/App.tsx`, `RecordingPanel.tsx`, `sync-utils.ts`):
  - `autoSync()` (~1306);
  - tap sync: `startTapSync`, `tap`, `skipTap`, and `finishTapSync`, which fills skipped bars proportionally by tick;
  - `dropSyncPointAtPlayhead()` ("p");
  - `nudgeSyncPoint(index, delta)` (arrow keys);
  - draggable waveform markers clamped by `clampSyncMove(points, i, t, duration)`, which keeps a 50 ms gap to neighbours;
  - a **separate sync undo stack** (`syncHistoryRef`);
  - `computeSyncConfidence(points)` → `good|fair|poor` per bar, from interval deviation against the median (<15% / <40%).
- **Weaknesses:**
  - Repeats are not expanded on the sync path; `barTicks` come from `score.masterBars` in written order. **[inf]**
  - Loading a new score **deletes all sync maps** (~2131).

### 1.5 Playback state
There is no state machine. `preferredSource: "synth"|"recording"`, `switchSource(target)` (~1272) maps the position across clocks and silences the other source. Tap-sync mode is just `tapCount !== null`.

### 1.6 Practice tools
- Speed via Signalsmith `rate`, pitch preserved; `SpeedControl.tsx` uses 5% steps.
- Pitch shift ±12 semitones.
- A-B loop by bar range, with saved loops recalled by 1-9.
- `loopGapSeconds` plays 4 count-in clicks between passes.
- Speed trainer ("ramp", App.tsx ~520).
- Click over the recording at synced bar times (`syncedClick`, downbeats only).
- Music-stand mode: full screen plus Screen Wake Lock, re-acquired on `visibilitychange` (~1729).
- Deep links: `apps/web/src/deep-link.ts` `parseDeepLink` handles `speed`, `loop=b3-8`, `t=`.

### 1.7 Portable bundle `.ovb`
- **Spec and code:** `docs/bundle-format.md`; `packages/bundle/src/{types,bundle}.ts`.
- **Container:** ZIP via fflate `zipSync`/`unzipSync`.
- **Layout:** `manifest.json`, `score/score.musicxml`, `recordings/<id>/<original filename>`. Audio keeps its **original encoded bytes**.
- **Manifest fields:**
  - `format: "openvoicing-bundle"`, integer `formatVersion` (`BUNDLE_FORMAT_VERSION = 1`, `MIN_BUNDLE_FORMAT_VERSION = 1`);
  - `title`, `attribution`, `assignment`, `sections`, `passages`, `score`;
  - `recordings[] {id, name, media, syncPoints?, loops?}`.
- **Reading and validation:**
  - `validateManifest` is hand-written and throws `BundleError` ("newer than this app supports… Update").
  - `readBundle` checks the `PK` magic and detects HTML served instead of a ZIP.
  - Unknown fields are ignored.
- **Doc/code drift:** the docs say v0 bundles are migrated, but `packages/bundle/test/bundle.test.ts:234` asserts that v0 is rejected.

### 1.8 Local audio
- `file.arrayBuffer()` → `buffer.slice(0)` before decoding, because **`decodeAudioData` detaches the buffer**.
- `apps/web/src/storage.ts` is a minimal IndexedDB key-value store (DB `openvoicing`, store `session`).
  - It stores raw ArrayBuffers and opens a connection per call.
  - It never calls `navigator.storage.persist()`, and it holds a single session rather than a library.

### 1.9 Tests
- Vitest per package. `test/sync-points.test.ts` covers exact anchors, extrapolation and inverse round trips.
- `recording-player.test.ts` mocks the Signalsmith node and a `FakeAudioContext`.
- `fake-indexeddb` for storage.
- Playwright `apps/web/e2e/*` with `freshApp()`: wipes IndexedDB via `addInitScript` and waits for the `window.__ovPlayer` test hook.

### 1.10 Take / leave
- **Take:**
  - framework-free core packages with `on() → unsubscribe` emitters;
  - a seconds-based media interface;
  - Signalsmith with full-state scheduling;
  - the Safari gesture rules;
  - the sync editing UX (tap with skip, drag/nudge with clamping, plant at playhead, separate undo, confidence flags);
  - bundle conventions;
  - Wake Lock;
  - the `freshApp()` test pattern.
- **Leave:**
  - the god component;
  - 50 ms polling as the clock;
  - `setTimeout` count-ins;
  - multiple AudioContexts;
  - deleting sync data on score change;
  - written-order ticks.

---

## 2. alphaTab (MPL-2.0)

Most useful single document: `packages/alphasynth/docs/ARCHITECTURE.md`, §"Timeline and Clock Inputs" (~lines 306-450).

### 2.1 External media synchronization
- **Player modes:** `PlayerMode` (`packages/alphatab/src/PlayerSettings.ts:152`) includes `EnabledBackingTrack`, `EnabledExternalMedia` and the `…WithSynthesizer` variants (1.10).
  - "With synth + media, count-in is skipped and a loop restart waits for the media to arrive at the loop start."
- **External media interfaces:** `IExternalMediaHandler` (`packages/alphatab/src/synth/ExternalMediaSynthOutput.ts:14`) is implemented by the app: `backingTrackDuration`, `playbackRate`, `masterVolume`, `seekTo(ms)`, `play()`, `pause()`.
  - `IExternalMediaSynthOutput.updatePosition(currentTimeMs)` is how the app pushes media time in.
- **Audio-element output:** `platform/javascript/AudioElementBackingTrackSynthOutput.ts` uses a hidden `<audio>` and polls `timeupdate` + `setInterval(_updatePosition, 50)`.
  - It re-applies `playbackRate` after a source change, because loading a new src resets it.
- **One timeline, pluggable clocks:** a single `PlaybackTimeline` (main thread) owns the position and is moved by exactly one *clock input*:
  - `MediaClockInput`, `PlayedFramesClockInput` or `WallClockInput`;
  - the active input is picked in `TimelinePlayerOutput._selectClock`.
  - **This is the cleanest structural idea in any of the references.**
- **No offset setting** (`website/docs/features/play-sync/video-sync.mdx`): users shift every sync point by hand. Groove Mate should have an explicit offset.

### 2.2 Media Sync Editor (`website/src/components/Playground/media-sync/`)
- **`model/timeline.ts`:**
  - `SyncMarker {kind:'start'|'bar'|'beat'|'end', masterBarIndex, occurence, synthTick, synthTime, synthBpm, syncTime, syncBpm?}`. A marker is a sync point iff `syncBpm !== undefined`.
  - `buildMarkers()` makes one marker per time-signature beat of every *played* bar.
- **`model/edit.ts`:**
  - `moveMarker(markers, i, timeMs)` clamps between the neighbouring sync points (`MIN_SYNC_POINT_GAP_MS = 20`) and turns the marker into a sync point.
  - `relayout()` sets `syncBpm = (Δsynth/Δsync)·synthBpm` for the segment and re-spaces the markers inside it.
  - `toggleMarker`; start and end markers are always sync points.
  - `autoSync()` puts points at song start, song end and every tempo change, scaled to the audible range.
- **`model/song-range.ts` `findSongRange`:** finds the first and last ≥1 s of sound above |x| ≥ 0.001, allowing gaps < 200 ms, searching within 10 s or 10% of each end.
- **Other model files:**
  - `model/audio.ts`: decode via `OfflineAudioContext(1,1,22050)`, then multi-level peaks.
  - `model/history.ts`: immutable undo reducer, limit 200.
  - `model/apply.ts`: `toFlatSyncPoints`.
- **`sync-timeline.tsx`:**
  - canvas waveform with DOM markers;
  - rAF playhead;
  - follow-scroll when the playhead leaves [5%, 85%], suppressed for `USER_SCROLL_GRACE_MS` after a manual scroll;
  - Ctrl+wheel zoom.
- **Keyboard UX** (`website/docs/guides/media-sync-editor.mdx`): ←/→ select, Shift jumps between sync points, Alt nudges 10 ms (Shift+Alt 100 ms).

### 2.3 Sync point data
```ts
// packages/alphatab/src/model/Automation.ts:37
interface FlatSyncPoint {
  barIndex: number;          // master bar (written) index
  barPosition: number;       // 0..1 within the bar
  barOccurence: number;      // 0 = first time the bar is played, 1 = second (repeats/jumps)
  millisecondOffset: number; // media time
}
```
- **Where sync points live:**
  - `MasterBar.syncPoints` (`model/MasterBar.ts:393`);
  - `Score.applyFlatSyncPoints` / `exportFlatSyncPoints` (`model/Score.ts:459/494`);
  - runtime form `BackingTrackSyncPoint {synthTick, synthTime, synthBpm, syncTime, syncBpm}` (`synth/IAlphaSynth.ts:19`), with `updateSyncBpm()` at :67.
- **Storage formats:**
  - GP8 `<BackingTrack>` with `FramePadding` and `<FrameOffset>` at 44.1 kHz (`importer/GpifParser.ts`);
  - alphaTex `\sync (bar occurrence ms [pos])`.

### 2.4 Musical ↔ audio time
- **Three axes:** song tick (960/quarter, repeats expanded), song ms (at score tempo), media ms.
- **Building the points** (`midi/MidiFileGenerator.ts`):
  - `generateSyncPoints(score)` :349 → `_playThroughSong()` :394 walks the played bars with an occurrence counter;
  - `_processBarTimeWithSyncPoints` :555 resolves each `(bar, occurrence, position)` to ticks and ms;
  - an end point extrapolates the last segment (:447-480);
  - `MidiUtils.ticksToMillis(t,bpm) = t·60000/(bpm·960)`.
- **Core map** (`packages/alphasynth/src/player/SyncPointMath.ts`), `syncTimeToSynthTimeMs` / `synthTimeToSyncTimeMs`:
  - identity when there are no points;
  - before the first point, interpolate from (0,0);
  - between points, linear;
  - after the last point, interpolate to (media end, song end) if known, otherwise extrapolate the last slope.
- **UI lookup** (`midi/MidiTickLookup.ts`): the private `MidiTickLookupTimeMap` (~118) keeps parallel `Float64Array` `ticks/times/syncTimes`, with anchors at every bar start, tempo change and sync point.
  - `tickToTime`/`timeToTick` (:148/:156) use binary search plus linear interpolation.
  - `updateSyncPoints` (:1010) **swaps the map atomically**.
- **Tempo** is piecewise-constant; `isLinear` ramps are not integrated. **[inf]**

### 2.5 Cursor and highlighting
- **Lookup tables:**
  - `MasterBarTickLookup` (`midi/MasterBarTickLookup.ts:32`) is a linked list of *played* bars with start/end ticks and times.
  - `BeatTickLookup` (`midi/BeatTickLookup.ts:37`) holds time slices = the union of onsets across voices, with `highlightedBeats`.
- **Finding the current beat:** `MidiTickLookup.findBeat(trackSet, tick, hint)` (:444):
  - fast path, O(1): the hint or the hint's next beat;
  - slow path: binary search over the played bars.
  - `cursorMode` is `ToEndOfBeat` when the next played bar is not index+1 (a repeat jump).
- **Placing the cursor:** `AlphaTabApiBase._internalCursorUpdateBeat` (:2835):
  - x is interpolated between this beat's `onNotesX` and the next's, but **only on the same system**;
  - no animation on a system change, a backward move or a non-adjacent bar.
  - `ToNextBeatAnimatingCursorHandler` animates **2× the distance in 2× the time**, so the cursor doesn't stall between updates.
  - The DOM side is a CSS `transition: transform` (`platform/javascript/HtmlElementContainer.ts:208`).
- **Highlighting:** add class `at-highlight` to SVG groups `b{beatId}` (`BrowserUiFacade.ts:992`, `BeatContainerGlyph.ts:385`).
- **Pause** snaps to the beat start (:4531).
- **Scrolling** (`ScrollHandlers.ts`):
  - `VerticalContinuousScrollHandler` scrolls on a system change;
  - `VerticalOffScreenScrollHandler` scrolls only when out of view;
  - `VerticalSmoothScrollHandler` scrolls over the system's musical duration.
- **Hit testing:** `rendering/utils/BoundsLookup.ts` (system → bar → beat → note); `getBeatAtPos` :346.

### 2.6 Repeat expansion
`midi/MidiPlaybackController.ts`:
- a stack of `Repeat`s, with voltas as a **bitmask** `alternateEndings & (1<<pass)`;
- `onClosing()` → `Continue|RepeatFromStart|Finished`;
- a jump table for D.C./D.S./Coda/Fine: each jump is taken once, only on the last pass, and after a jump all repeats play as the final pass.

### 2.7 Range and loop
- `api.playbackRange {startTick,endTick}` uses expanded ticks, so a range covers one *occurrence* of a repeated bar. `api.isLooping`.
- `PlaybackTimeline._checkEnd` (`alphasynth/src/player/PlaybackTimeline.ts:716`) seeks the media back to the start on a loop. **With media, the loop is not seamless.**

### 2.8 Count-in and metronome
- **Metronome:** `MidiFileGenerator._generateMetronome` (:719) emits one click per time-signature beat, anacrusis-aware. Accent velocities are 120/90/70.
- **Count-in:** `alphasynth/src/player/CountInPlanner.ts` gives one bar at the tempo and meter of the start tick, **extended to the beat the start falls on** (starting on beat 3 in 4/4 gives 6 clicks).
- **Count-in is skipped when media drives the time.**

### 2.9 Scheduling and drift prevention
- **Synth output:** Worker → AudioWorklet over a `MessageChannel` (no SharedArrayBuffer, so it works on GitHub Pages), in 1024-frame chunks.
  - The position counts only **frames actually played**, plus `outputLatency + baseLatency`.
  - Chromium briefly reports 0 latency after `resume`, so the last non-zero value is kept (`webaudio/WebAudioOutput.ts:487-500`).
- **`MediaClock`** (`alphasynth/src/player/MediaClock.ts`) fits a line through (mediaTime, monotonic now) observations:
  - each update is `Unchanged | Sync | ForwardSeek | BackwardSeek`;
  - tolerance = max(250 ms, 2 × median update interval × rate);
  - the anchor is smoothed over 3 s, and the clock stalls if the media hasn't moved within the horizon;
  - **the position never moves backwards except on a seek**;
  - reported accuracy: within 6 ms RMS.
  - This is needed for `<audio>`/YouTube. With our own Web Audio playback the clock is exact and most of it is unnecessary.

### 2.10 Take / leave
- **Take (re-implemented clean-room, no copied files):**
  - the `(bar, occurrence, position, time)` anchor model;
  - a played-bar list as the backbone;
  - binary-search time maps swapped atomically;
  - hint-based beat lookup;
  - the cursor interpolation and jump rules;
  - the three scroll strategies;
  - the count-in planning rule;
  - the sync-editor algorithms;
  - "single timeline + pluggable clock input".
- **Leave:** alphaSynth, the renderer, GP import, and the worker protocol.

---

## 3. WaveSurfer.js (BSD-3-Clause, v8.1.2)

### 3.1 Structure
- `src/wavesurfer.ts` (`class WaveSurfer`) composes three parts:
  - `Player` (`src/player.ts`, a duck-typed `HTMLMediaElement` wrapper);
  - `Renderer` (`src/renderer.ts`);
  - plugins (`src/define-plugin.ts`).
- While playing, a rAF loop (`src/frame-scheduler.ts`) reads `player.getCurrentTime()`. The renderer has no clock; it only takes `renderProgress(0..1, isPlaying)`.

### 3.2 Rendering and decoding
- **Peaks are recomputed per pixel at render time:** `calculateLinePaths` (`src/renderer-utils.ts:466-511`), `calculateBarSegments` (:132). There is no cached pyramid.
- **Long files:** `renderMultiCanvas` (`renderer.ts:715-790`) uses canvases of at most `MAX_CANVAS_WIDTH = 8000` px and lazily draws the visible canvas ±1.
- **Cursor and progress are CSS-only.** Zoom triggers a full `reRender()`.
- **Second decode:** `src/decoder.ts` decodes a second copy at **8 kHz** in its own AudioContext.
- **Precomputed peaks are supported:** pass `peaks` + `duration` with no `url` and nothing is fetched or decoded. The minimap plugin creates exactly such a render-only instance (`src/plugins/minimap.ts` ~222).

### 3.3 Regions, timeline, zoom
- **Regions** (`src/plugins/regions.ts`, 1,404 lines):
  - a zero-length region is a draggable marker;
  - events `region-update` (live) and `region-updated` (end);
  - regions are virtualised outside the viewport.
  - **No snapping and no built-in loop.** The looping in `examples/regions.js` restarts on `timeupdate`, so it is at least one frame late.
- **Timeline** (`src/plugins/timeline.ts`): only a uniform seconds grid, so it can't draw a bar grid from anchors.
- **Zoom** (`src/plugins/zoom.ts`): keeps the time under the pointer fixed (`pointerTime = (scrollX + x)/oldPxPerSec`).

### 3.4 Driving it from an external engine
- `Player` only touches `currentTime`, `paused`, `duration`, `readyState`, `play/pause` and events, so an `EventTarget` adapter cast to `HTMLMediaElement` and fed with our own peaks would work. **[inf]**
- This is undocumented duck typing, and v8 just introduced breaking changes (`CHANGELOG.md`).
- **Size:** core + regions + timeline is ~18–23 KB gzipped [inf, not built]. There are no runtime dependencies.

### 3.5 Verdict
Write our own waveform, about 650 lines:
- peak pyramid ~80;
- visible-window canvas ~150;
- zoom/pan ~100;
- cursor ~40;
- interactions ~200;
- bar grid ~100.

We'd have to write the bar grid, snapping and engine-side loops even with WaveSurfer. Fallback if time is short: WaveSurfer with the media-adapter pattern, version pinned.

---

## 4. Groove Studio (`../GrooveScribe-mobile`, GPL v2)

```
query string ─► GrooveData ─► ABC ─► SVG (abc2svg 1.3.2, one <svg> per line)
                         └──► MIDI (jsmidgen) ─► MIDI.js soundfont playback
```

### 4.1 Data structures
- **`GrooveData`** (`js/grooveData.js:51-81`, factory `createGrooveData` :92):
  - meter and grid: `timeDivision` (4/8/16/32, triplets 12/24/48), `numberOfMeasures` (parse clamps to 1..10), `numBeats`/`noteValue`;
  - note lanes: `hh_array`, `snare_array`, `kick_array`, `toms_array[4]`, `crashes_array[2]` (fork-only), `sticking_array`. Each slot holds an **ABC token string** or `false`, at *grid* resolution;
  - `tempo` (**always quarter-note BPM**), `swingPercent`, `metronomeFrequency`, `metronomeBeatQuarters`.
- **Library record** (`js/studio/library.js`, `SCHEMA_VERSION = 1` :12):
  - groove: `{schemaVersion, id, name, folder, query, practice?, createdAt, updatedAt}`;
  - song: `{…, kind:'song', song}`.
- **Song** (`js/studio/song.js:28-55`):
  - `{version:1, numBeats, noteValue, division, tempo, metronome, showTempo, parts[]}`;
  - `tempo` counts **counted beats** (dotted quarters in 6/8, 9/8, 12/8) and is clamped to 30..240;
  - each part is `{id, label (≤40), repeat 1..8 (UI 1..4), blocks[]}`, and each block is `{id, query}` with 1–2 measures and the song's meter and grid;
  - `MAX_BLOCKS = 200`.
- **`normalizeSong(raw)` (:485) is the validator to mirror.** `validBlock` (:460) silently drops mismatched blocks.

### 4.2 Real example (made with the repo's own functions)
```json
{ "kind": "groove-studio-backup", "schemaVersion": 1, "exportedAt": "2025-12-13T04:26:40.000Z",
  "grooves": [
    { "schemaVersion": 1, "id": "demo-id", "kind": "song", "name": "Demo song", "folder": null,
      "song": { "version": 1, "numBeats": 4, "noteValue": 4, "division": 8, "tempo": 80,
        "metronome": false, "showTempo": true,
        "parts": [
          { "id": "p-t4zzgj1oztwmo", "label": "Verse", "repeat": 2, "blocks": [
            { "id": "b-fh3vma1h00rtz", "query": "?TimeSig=4/4&Div=8&Tempo=80&Measures=2&H=|xxxxxxxx|xxxxxxxx|&S=|--o---o-|--o---o-|&K=|o---o---|o---o---|&T1=|--------|--------|&T4=|--------|--------|&C1=|x-------|--------|" } ] },
          { "id": "p-ltesxt1sg9zy1", "label": "Fill", "repeat": 1, "blocks": [
            { "id": "b-1v0yk8njbmg0g", "query": "?TimeSig=4/4&Div=8&Tempo=80&Measures=2&H=|--------|--------|&S=|--------|--------|&K=|--------|--------|&T1=|--------|oooo----|&T4=|--------|----oooo|" } ] } ] },
      "createdAt": 1765600000000, "updatedAt": 1765600000000 } ] }
```
`songLength` → `{written: 4, played: 6}`; `sheetLines(song,{perLine:4})` → `[0,0,1,1]`.

### 4.3 URL serialization (`js/urlSerialization.js`)
- **Entry points:** `getGrooveDataFromUrlString` :48, `getUrlStringFromGrooveData` :236 (it prefixes `window.location`; make it pure when porting).
- **Lanes:** `H, S, K, T1..T4, C1, C2, Stickings`, written as `|`-separated tab strings.
- **Character → ABC tokens:** `js/noteArrays.js` `tablatureToABCNotationPerNote` :43 (and the reverse at :183).
- **Compatibility traps:**
  - Missing `H/S/K` lanes produce a **default rock beat**, not silence (`GetDefault*Groove`, :386-456).
  - `T2/T3/C1/C2` are written only when they hold notes.

### 4.4 ABC generation
- **Entry point:** `createABCFromGrooveData(gu, gd, width, {measuresPerLine, stretchLast, beamBeats})` (`js/abcNotation.js:839`).
- **Header:** `get_top_ABC_BoilerPlate` (:640) writes `L:1/32`, `%%pagewidth`, the `%%map drum … heads=Xhead print=…` note-head maps (:699-708), `%%staves (Stickings Hands Feet)` and `K:C clef=perc`.
- **Line breaks:** each `\n` in a voice is a line of music, and abc2svg emits one `<svg>` per line.
- **Measures per line:** the default is 2 (1 for 32-slot measures), overridable (`create_ABC_from_snare_HH_kick_arrays` :744, lines 772-777).
- **Songs:** `songSvg` (`js/studio/songSheet.js:13`) renders `writtenGroove` with one measure per line, then `songAbc` (`song.js:411`) re-flows it:
  - every part starts a new line, with `perLine` measures per line;
  - ×2 gets `|:`…`:|`; ×3 and more get "Play Nx" plus `||` (Groove Mate draws `|:`…`:|` for those too, under "Play Nx");
  - part labels and tempo are `"@x,y"` annotations.
- **Where 4 measures per line is used:** the wide song screen (`songApp.js:186-190`, when the sheet is ≥700 px wide) and PDFs (`PRINT_MEASURES_PER_LINE = 4`, `exportPdf.js:22`). CLAUDE.md wrongly says the PDF uses 2.

### 4.5 abc2svg integration
- **Version:** `js/abc2svg-1.js` is 1.3.2 (2015-09-04), © Jean-François Moine, **GPL v2 ("version 2 as published")**.
- **Call:** `gu.renderABCtoSVG` (`js/groove_utils.js:822`) → `new Abc(SVGLibCallback).tosvg(...)`.
- **Callbacks** (`SVGLibCallback`, groove_utils.js:751-818):
  - `anno_stop(type, istart, iend, x, y, w, h)` injects `<rect class="abcr" id="abcNoteNum_…">` per note;
  - `get_abcmodel` is stubbed.
  - `istart`/`iend` are **character offsets into the ABC source**.
  - In 1.3.2, `get_abcmodel(tsfirst, voice_tb, anno_type, info)` is called in `output_music()` *before* layout with the time-sorted symbol list (verified in the minified source). That makes the renderer's own symbol times available. Checking that each symbol carries `.time` and `.istart` is a Phase 0 spike.
- **Highlighting is percent-based** (`highlightNoteInABCSVGFromPercentComplete`, :890) with known defects:
  - crash-only slots are miscounted;
  - the Feet voice is out of order;
  - it is disabled for songs (`songSheet.js:23`).
  - The song page highlights a whole line via `playheadAt` (`song.js:322`).

### 4.6 Drum mapping and samples
- **MIDI numbers** (`js/constants.js:44-73`, `MIDI_from_HH_Snare_Kick_Arrays` in `js/midiFile.js:111`). GM channel 9, plus custom notes:
  - kick 35; snare 38 (accent 22, ghost 21); cross-stick 37; buzz 104; flam 107; drag 103 (**no sample**);
  - hi-hat 42 (accent 108, open 46, foot 44); crash 49; ride 51; bell 53; stacker 52; cowbell 105;
  - toms 48/47/45/43; crash L 57, crash R 55; metronome 76/77.
- **Velocities:** 85 normal, 120 accent, 50 ghost.
- **Samples:** raw files in `soundfont/NewDrumSamples/{OGG,MP3}` (32 files each, ~400 KB); originals in `WAV (Orig)/`.
- **Credits:** `soundfont/NewDrumSamples/CREDITS.md` says Crash L/R come from **Naked Drums by Wilkinson Audio (SFZ port by kinwie), CC-BY 4.0**. The rest ship with Groove Scribe.

### 4.7 Playback engine
- **MIDI.js** schedules notes on the Web Audio clock. Its `MIDI.Player.currentTime`, however, advances by `setTimeout` (`MIDI.js/js/MIDI/Player.js:148`), so visual position is jittery.
- **`StudioEngine`** (`js/studio/engine.js`): events `ready/play/stop/loop`. `position()` = `currentTime/endTime`.
- **Count-in** is a separate MIDI file loaded first. Tempo steps are applied on `'loop'`.

### 4.8 Repeats
- Only `part.repeat` exists: no voltas and no D.S.
- `playedGroove` (`song.js:304`) concatenates the repeats.
- `playheadAt` (:322) builds the sequence `{part, pass, block, measure}`, one entry per played measure.

### 4.9 PDF
- `js/studio/pdf.js` is a hand-written A4 PDF with one JPEG per page.
- `exportPdf.js`: 200 dpi, 40 pt margins, 4 measures per line, **greedy page filling where a line never splits** (`drawPages` :100). This is the algorithm to reuse for on-screen pages.

### 4.10 Practice
- `js/studio/practice.js`:
  - `PracticeSettings {bpm, speedUp, startBpm, targetBpm, step, loopsPerStage, countIn 0..2, metronome, fromMeasure, toMeasure}`;
  - `tempoStages` :63, `progressAt` :84.
- `practiceView.js`: beat pads driven from `engine.position()` in rAF.

### 4.11 Storage and import/export
- **IndexedDB:** DB `groove-studio` v1, store `grooves` (`js/studio/storage.js`).
- **localStorage:** `grooveStudio.*` keys hold synchronous unsaved-edit stashes.
- **Backup format:**
  - `makeBackup` (`library.js:155`) → `{kind:'groove-studio-backup', schemaVersion:1, exportedAt, grooves[]}`;
  - `parseBackup` (:173) **rejects `schemaVersion > 1` and drops unknown fields**;
  - `mergeBackup` (:239): the newer `updatedAt` wins, and nothing is ever deleted.
- **Links:** `grooveQueryFromLink` (:143) accepts any host.

### 4.12 Tests
- Vitest (jsdom): `tests/studio/*.test.js` are the pure-logic tests to port.
- `tests/fixtures/coverage-grooves.js` is the articulation corpus.
- Playwright `golden-master.spec.js` produces byte-identical SVG+MIDI snapshots. Service workers are blocked, and requests are hermetic (`tests-e2e/fixtures.js`).

---

## 5. Secondary references

### 5.1 steminize (MIT)
- **Engine:**
  - `src/player/player.ts` `class Player` (line 39): one AudioWorkletNode `'stem-player'` → master gain.
  - `src/player/worklet.ts` renders sample by sample and reports `{pos, playing, ended, passes, tempo, countingIn}` every 8 quanta (~23 ms).
- **Time-stretch in the browser:** `soundtouchjs` 0.3.0 (**LGPL-2.1**), driven inside its own worklet (`src/player/mixcore.ts` `Renderer`).
  - The metronome is mixed *before* stretching so it stays in step.
  - Signalsmith Stretch is used only in the native Tauri build (`src-tauri/src/engine/renderer.rs`). Its `audible()` subtracts the stretcher's input latency, so the playhead follows what is heard.
- **`src/player/transport.ts` `Transport`** (pure, testable):
  - sample-accurate loop passes (`setLoop`, `endPass`, flushing the stretcher on wrap);
  - a gap and a count-in at the *local* beat period (`localPeriod()`);
  - a speed trainer.
- **Smooth playhead:** `Player.smoothPos()` (~190) extrapolates from the last report, capped at 60 ms.
- **Storage:** OPFS library (`src/library/opfsBackend.ts`). It writes `meta.json` last as the commit marker, deletes folders without one, and calls `navigator.storage.persist()`.
- **Sync:**
  - `src/analysis/beats.ts` is a dependency-free beat and downbeat tracker: spectral-flux envelope, autocorrelation tempo, DP tracking, low-band downbeat.
  - `src/lyrics/tabSync.ts`: `TabAnchor {charOffset, time, locked}`, piecewise-linear `charOffsetAt` (:54) and its inverse `timeAtCoord` (:87). `repeatPlan(bars)` (:657) unrolls `x3` repeats.

### 5.2 abcjs (MIT)
- **Timing:** `src/api/abc_timing_callbacks.js` `TimingCallbacks` runs on the **wall clock** (rAF + a 60 ms `setTimeout` jogger, `currentTime = timestamp - startTime + 16`). That is unsuitable for following a recording.
- **Cursor:** x is interpolated with `ev.left + (now-ev.ms)·(ev.endX-ev.left)/(next.ms-ev.ms)` (`doBeatCallback`, :190-260).
  - `getLineEndTimings()` (:420) with `lineEndAnticipation` is exactly the "turn the page early" knob.
- **`src/data/abc_tune.js` `setupEvents`** (:438):
  - events `{milliseconds, line, measureNumber, left, endX, elements (SVG nodes), startChar, endChar}`;
  - expands only `|: :|` plus 1st/2nd endings.
- **Layout and classes:**
  - fixed bars per line via `wrap.preferredMeasuresPerLine` (`src/parse/wrap_lines.js:317`);
  - `add_classes` produces per-measure classes `abcjs-mm<n>`.
- **Drums:** `%%percmap` and `%%MIDI drummap` work, but there is **no `%%map`**, so Groove Studio's ABC would need translating.
- **Verdict:** use its ideas, not the library.

### 5.3 OpenSheetMusicDisplay (BSD-3)
- **Cursor:** `src/OpenSheetMusicDisplay/Cursor.ts` is an overlay `<img>`.
  - `updateCurrentPage()` (:500) and `attachToPage()` (:527): page index = f(musical time).
  - `GraphicalMusicSheet.calculateXPositionFromTimestamp` (:1165).
- **Iterator:** `MusicPartManagerIterator.ts` keeps `CurrentSourceTimestamp` vs **`CurrentEnrolledTimestamp`** (written vs played).
- **Layout rules:** `EngravingRules.RenderXMeasuresPerLineAkaSystem` (:720) and `FixedMeasureWidth`.
- **Rendering a window:** `drawFromMeasureNumber`/`drawUpToMeasureNumber`.
- **No PlaybackManager:** it isn't in this repo.

### 5.4 abc2svg versions

| | Groove Studio's vendored copy | npm `abc2svg` |
|---|---|---|
| Version | 1.3.2 (2015) | 1.22.1 (deprecated on npm) |
| License | GPL-2 only | **LGPL-3.0** |
| Callbacks | `anno_start/anno_stop` (7 args), `img_out`, `get_abcmodel`, `errbld`, `errmsg`, `imagesize`, `page_format`, `read_file` | adds an 8th `s` argument; `snd-1.js`/`play-1.js` playback; `%%percmap` |
| Directives | `%%barsperstaff` (ignores source newlines when set), `%%measurenb`, `%%map`, `%%voicemap`, `%%pagewidth`, `%%stretchlast` | — |
| Missing | `%%percmap`, audio | — |

---

## 6. Open questions for review

**Status on 2026-12-13** (see PLAN.md §13):
- **Decided:**
  - question 1: GPL-2.0-only;
  - question 3: bundles leave the audio out by default;
  - question 5: desktop only for v1.
- **Accepted as proposed with the merged plan, not separately decided:**
  - question 2: written sheet by default, unrolled as an option;
  - question 4: port to TypeScript with golden tests.

The original questions follow for the record.

1. **License identifier.**
   - abc2svg 1.3.2 is GPL-2 *only*, so the combined app is GPL-2.0-only.
   - Groove Studio's `package.json` says `GPL-2.0-or-later`, while Groove Scribe's `LICENSE.txt` says "GPL V2".
   - Proposal: own files `GPL-2.0-or-later`, the distributed app `GPL-2.0-only`. See THIRD_PARTY.md.
2. **Sheet view in practice mode.** Should it show the *written* sheet (repeat signs, so the cursor jumps back on a repeat) or an *unrolled* sheet (no jumps, so page turns always move forward)? ARCHITECTURE.md proposes written by default with unrolled as an option.
3. **Teacher-provided recordings.** Should bundles be allowed to carry audio, or only arrangement + sync with the student supplying their own copy? Copyright makes "sync-only, audio matched by fingerprint" important. Both are supported in DATA_FORMAT.md.
4. **Code sharing with Groove Studio.** Copy and port to TS with golden tests (proposed), or extract a shared package later?
5. **Mobile.** The app is desktop-first. Is iPad Safari a target (Wake Lock, decode formats, gesture rules)?

---

## 7. Phase 0 spike results

Run on 2026-12-13 on the throwaway branch [`spike/phase0`](https://github.com/piupiuisland/groove_mate/tree/spike/phase0) (commit `2726793`; pushed, never merged). The code and raw results are in `spikes/` there.
- S1 ran in Node against Groove Studio at `7931695`.
- S2–S4 ran headless in Playwright's Chromium 160, Firefox 162 and WebKit 27.2 on macOS.
- Headless browsers use a fake audio device, so the S3 numbers show what each browser *reports*, not real device latency. Real Chrome, Firefox and Safari with speakers and Bluetooth headphones are checked in Phase 2 (PLAN.md).

### S1: abc2svg 1.3.2 gives a time for every note: **yes**

Method: the four `examples/` songs plus a triplet song with flams and drags. Each was turned into ABC by Groove Studio's own code (`createABCFromGrooveData` + `songAbc(perLine: 4)`), rendered by the vendored `abc2svg-1.js`, and the symbols passed to `get_abcmodel` were compared with the `anno_stop` boxes and Groove Studio's note arrays.

- `get_abcmodel(tsfirst, voice_tb, anno_type)` receives every symbol in time order (`s.ts_next`). Each note symbol has `time`, `dur`, `istart`, `iend`, `v` (voice: Stickings, Hands, Feet) and `type` (an index into `anno_type`).
- **Every** note symbol had a `time` and an `istart` (0 missing in 184 notes).
- **Every** note joins **exactly one** `anno_stop` note box through `istart`, and every box joins a note. Boxes arrive in SVG-line order, so the line of each box is known from the `img_out` calls.
- Note times sit exactly on the grid, and the set of sounding slots equals the slots with notes in Groove Studio's arrays (0 missing, 0 extra, in every song).
- **Time units:** a whole note is 1536 units, so a 4/4 bar is 1536 and a 6/8 bar 1152. **In triplet grids a bar is longer** (2304 units in 4/4 with `Div=12`), because Groove Studio writes triplets as tuplets of longer notes. The note map must therefore take each bar's length from its `bar` symbols and never assume 1536 per whole note.
- Grace notes (flam, drag) appear as `grace` boxes (a drag apparently gives two boxes for one grace symbol **[inf]**). They carry no time of their own and are skipped, as Groove Studio does.
- abc2svg needs no browser globals: it runs in Node, so the note map can be unit-tested without a browser.

**Consequence:** the note map in ARCHITECTURE.md §5 works as designed. No percentage-based highlighting is needed.

### S2: Signalsmith timing and loop accuracy: **yes, with one scheduling rule**

Method: a 20 s input with a sharp burst every 0.5 s over a quiet 220 Hz tone was played through `signalsmith-stretch` 1.3.2 in an `OfflineAudioContext` (48 kHz). Burst onsets in the output were compared with `output + (inputOnset − input) / rate`.

| Case | Mean error | Range | Notes |
|---|---|---|---|
| `AudioBufferSourceNode`, rate 1 (reference) | 0 ms | 0 ms | |
| Signalsmith, rate 1 | +0.8 ms | 0.0 … +2.0 ms | `latency()` = 120 ms |
| Signalsmith, rate 0.75 | +0.5 ms | −0.8 … +1.9 ms | |
| Signalsmith, rate 0.5 | +0.4 ms | −0.3 … +0.9 ms | |
| Loop seam at 3.0 s, rate 1 and 0.75, scheduled 0.5 s before the seam | +0.5 … +0.8 ms on both sides | −0.6 … +2.0 ms | no glitch: the largest sample jump at the seam was 0.8–0.9× that of steady playback |
| Two future segments queued at once | — | — | **the first segment is lost**: 2.5 s of silence, then the second plays correctly |

- **Signalsmith already compensates its own latency** when given `output`, to within about 2 ms (the error is the stretcher smearing the attack). Groove Mate adds no compensation of its own. That is well inside the 5 ms engine budget.
- The results were identical in all three browsers (same WASM). Firefox has no `OfflineAudioContext.suspend()`, so its seam case could not run offline; the seam logic is browser-independent JS in the worklet.
- **Scheduling rule:** in `schedule()`, every change still in the future is removed before the new one is added. The worklet's `outputTime` defaults to the current time, not to the new change's `output` time. So **only one change may be pending at a time**: schedule the next segment (loop seam, rate change) only after the previous one has started. A look-ahead scheduler does exactly that, scheduling each seam a few hundred ms ahead. Passing the undocumented `outputTime` doesn't help: it also drops the segment that is playing.
- `schedule({output})` should be sent at least `latency()` (120 ms) ahead, as the README says; the look-ahead is set to ≥ 250 ms for the recording voice.

### S3: latency reporting: **all three report it, but `getOutputTimestamp()` means different things**

Each browser had `getOutputTimestamp()` and `outputLatency`. Typical headless values:

| | `baseLatency` | `outputLatency` | `currentTime − getOutputTimestamp().contextTime` | Notes |
|---|---|---|---|---|
| Chromium | 5.3 ms | 32 ms (**0 in the first 100 ms** after `resume`) | 33.4 ms | first timestamp was stale (performanceTime 1 s old) |
| Firefox | 0 | 22.7 ms | 22.7 ms | |
| WebKit | 2.7 ms | 15.8 ms | **2.7 ms** | the timestamp leaves out `outputLatency` |

**Consequence:** `getOutputTimestamp()` can't be the main source of the heard time, because WebKit's leaves out the output latency. ARCHITECTURE.md §4.4 changes to: heard time = `currentTime − outputLatency − baseLatency`, smoothed against `performance.now()`. The `baseLatency` term is **provisional**: Chromium's lag was `outputLatency` + 1.4 ms, not + 5.3 ms, and Firefox's was `outputLatency` alone, so it may be about 4 ms early in Chromium. The last non-zero `outputLatency` is kept, and a user offset calibration is added (needed for Bluetooth anyway). Real devices are measured in Phase 2.

### S4: Safari decodes the OGG samples: **yes in WebKit; real Safari to be confirmed**

- All 8 tested samples (kick, snare, hi-hat closed and open, crash, ride, floor tom, click) decode as OGG **and** MP3 in all three engines; `canPlayType('audio/ogg; codecs="vorbis"')` is "probably" everywhere.
- Durations agree within 3 ms. The first-onset difference between the MP3 and OGG decodes is at most 1.7 ms (WebKit) and usually 0, so either format keeps drum timing.
- Playwright's WebKit is not Safari and may not share its codecs. **Plan:** ship OGG, test-decode one OGG at start-up, and switch to the MP3 set if it fails. Both sets are already in Groove Studio. Real Safari is checked in Phase 2.
