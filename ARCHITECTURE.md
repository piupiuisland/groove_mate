# Groove Mate: proposed architecture

Status: **proposal for review**. It builds on [RESEARCH.md](RESEARCH.md) and the repository plan ([docs/repository_plan.md](docs/repository_plan.md), written under the old name "Groove Player"). Formats are in [DATA_FORMAT.md](DATA_FORMAT.md), phases in [PLAN.md](PLAN.md), and licenses in [THIRD_PARTY.md](THIRD_PARTY.md).

## 1. Scope

Groove Mate is a **desktop-first, local-first PWA built with Svelte + TypeScript + Vite** (stack decided 2026-12-13). It runs in a browser tab or installed in its own window. A drummer:
1. opens a drum arrangement from Groove Studio, often one their teacher made;
2. adds a recording of the real song;
3. syncs score and recording;
4. practises with the score scrolling and turning pages in full screen, with loops, slow-down, count-in and an optional drum guide track or click.

**Non-goals for v1:**
- score editing (Groove Studio does that);
- backend, accounts or cloud sync;
- MusicXML/GP import;
- video;
- stem separation;
- mobile-first layout.

**Constraints:**
- Svelte 5 + TypeScript (strict) + Vite + Web Audio + IndexedDB + abc2svg;
- desktop-first PWA: installable, works offline, static GitHub Pages deploy with relative URLs;
- target browsers: current desktop Chrome, Edge, Firefox and Safari; desktop only for v1, no iPad (decided 2026-12-13);
- GPL v2;
- minimal dependencies;
- core engines independent of Svelte.

## 2. Key decisions

| # | Decision | Why | Simpler alternative considered |
|---|---|---|---|
| D1 | **One clock: the `AudioContext`.** A pure `PlaybackPlan` maps context time ↔ media time ↔ score tick. Everything reads it: recording, drum samples, click, cursor, page turns. | No drift between what's heard and what's shown. OpenVoicing (50 ms poll) and abcjs (wall clock) both show the failure modes. | `<audio>` + `timeupdate` + alphaTab-style `MediaClock` smoothing. Works, but adds 4–66 Hz jitter handling and can't sample-align clicks or loops. |
| D2 | **Recording plays through Signalsmith Stretch** (AudioWorklet, MIT), scheduled with `schedule({output: ctxTime, input, rate})`. | Speed changes keep pitch. The recording is pinned to context time, and loops are sample-accurate. | `AudioBufferSourceNode` (changes pitch when the rate changes) or `<audio>.preservesPitch` (imprecise position). Kept as the **fallback** for rate = 1 and for diagnosing worklet problems. |
| D3 | **Render with the abc2svg 1.3.2 vendored from Groove Studio.** | Same ABC dialect and look as Groove Studio. GPL-2 compatible. Has the hooks we need. | abcjs (MIT) would need an ABC translation (`%%map` → `%%percmap`) and gives a different look. Modern abc2svg is LGPL-3 and incompatible. |
| D4 | **Port Groove Studio's pure modules to TypeScript**, with golden tests against the original JS. | Compatibility is defined by its behaviour. TS port = typed core and no `GrooveUtils` god object. | Import the JS as-is. That drags in globals (`window.location`, `GrooveUtils`) and gives untyped data. |
| D5 | **Sync anchors live on musical positions in the played sequence** `(partId, pass, measureInPart, beat)`, resolved to ticks on load. | They survive score edits and repeats (the alphaTab idea). Fixed BPM is the 0-anchor case. | Raw ticks (OpenVoicing): they break whenever the score changes. |
| D6 | **Own canvas waveform**, no WaveSurfer. | We need a bar grid from anchors, snapping and engine-side loops. WaveSurfer has none of these and wants to own a media element. | WaveSurfer v8 with a media adapter. This is the fallback if the timeline slips. |
| D7 | **Single Vite package with folder boundaries enforced by lint**, not a monorepo. | Small team, one deploy target. Boundaries still checked. | pnpm workspaces (OpenVoicing): more tooling for no current benefit. |
| D8 | **No state library.** Core controllers are plain TS classes implementing the Svelte store contract (`subscribe`). Continuous position is *pulled* per animation frame. | No React-style "73 useState" sprawl and no framework lock-in. Position updates don't trigger re-renders. | A state-machine library: not needed for ~8 states. |
| D9 | **PWA with a hand-written service worker.** The precache list is generated after the Vite build: every file in `dist/`. | Desktop install plus offline with no new runtime dependency. The worker is small (~120 lines) and its rules are ours. Generating the list removes Groove Studio's "forgot to add the file to the precache list" bug class. | `vite-plugin-pwa` (MIT, Workbox). A good option, but it adds Workbox and build-time configuration for what is a static file list plus three caching rules. It stays the fallback if our worker grows. |

## 3. Module map

```
src/
  core/                      framework-free TypeScript; no DOM except where noted
    groove/                  PORT of Groove Studio pure modules (GPL-2, attribution header)
      constants.ts musicMath.ts noteArrays.ts grooveData.ts urlSerialization.ts
      grooveModel.ts song.ts library.ts       ← parse, normalizeSong, backups (reading only)
      validate.ts            Groove Mate's own import check: problems by part and bar (not a port)
                             plus warnings: triplets rounded onto the 1/32 grid, swing on a triplet grid
      triplets.ts            finds triplets rounded onto the 1/32 grid (for the warning and regrid)
      regrid.ts              moves a 1/16 or 1/32 song to the 1/48 grid, snapping rounded triplets
                             (`node scripts/regrid.ts song.json`; docs/plans/tuplets.md PR 1)
    score/                   arrangement → played sequence → timeline
      arrangement.ts         Groove record | Song record → Arrangement (parts, blocks, measures)
      sequence.ts            repeat expansion: PlayedMeasure[] ↔ WrittenMeasure[]
      ticks.ts               PPQ 960, ticks per measure
      timeline.ts            ScoreTimeline: played measures, ticks per measure and beat, tempo, drum hits and clicks
      events.ts              PORT of midiFile.js: GrooveData → DrumEvent[] + clicks (notes, velocity, swing, open hi-hat choke)
    notation/                ABC + abc2svg (no DOM needed: rendering runs in Node too; render runs in main thread)
      abc.ts                 PORT of abcNotation.js + songAbc (byte-identical ABC); unrolled sheet
      abc2svg.ts             typed wrapper around the vendored `Abc` (lazy chunk; callbacks, one SVG per line)
      noteMap.ts             anno_stop boxes + get_abcmodel symbols → NoteMap (measure segments, onsets → boxes)
      sheet.ts               song → line SVGs (fixed 800 px layout, 4 bars a row) + note map
      layout.ts              lines → pages (greedy, line never split), page lookup by measure
    sync/
      syncMap.ts             SyncMap types, default map, resolve (fixed tempo, or anchors at played bars) → TimeMap
      pauses.ts              fixed mode with pauses: the layout (tempo, first downbeat, pauses in ticks) → time map points; the drum lane's shift, stretch and pause edits
      timeMap.ts             tick ↔ mediaSec piecewise-linear, Float64Array + binary search, immutable; constant tempo = score seconds
      edit.ts                fixed mode: tempo, first downbeat, nudge, tap tempo, pauses (Phase 2); later anchors: tap-sync, move/nudge with clamping, insert/delete, confidence, undo history
      analysis/              (worker) peaks pyramid (peaks.ts, peaks.worker.ts); later onset detection, song-range, optional beat tracker
    audio/                   Web Audio only; knows nothing about scores
      samples.ts             the drum kit by MIDI note (public/samples), fetch ahead, OGG with MP3 fallback
      output.ts              AudioOut: single AudioContext (gesture/resume), voices with choke, buses
                             (drums, click → master), heard time (latency probe)
      recordingVoice.ts      Signalsmith node wrapper (load buffers, schedule segments); AudioBufferSourceNode fallback at rate 1
      mix.ts                 drum hits mixed into one mono track without a context (same samples, gain, choke): for drawing
    playback/
      plan.ts                PlaybackPlan: pure ctxTime ↔ mediaTime ↔ tick segments (count-in, play, loop wrap, gap)
      scheduler.ts           look-ahead loop: plan → audio/* calls (25 ms tick; 150 ms horizon for drums/click, ≥ 250 ms for the recording)
      controller.ts          PlaybackController state machine; public API for UI; positionAt(performance.now())
                             heardMediaAt (what a tap means), retime (a sync edit while playing)
      drumTrack.ts           the score's drums as a track and peaks at the score's tempo: Song Setup's drum lane
      web.ts                 the controller on the Web Audio output (so ui/ never imports core/audio)
    practice/                loops, speed trainer, count-in settings, saved loops
    storage/                 IndexedDB repositories (projects, audio blobs, peaks, sync, settings)
      db.ts                  database `groove-mate` v1: every store of DATA_FORMAT §5, one connection
      project.ts projects.ts Project objects (defaults, scoreHash) and the project library
      sessions.ts            practice history: a visit's sessions (SessionTracker), totals per song
      recordings.ts          a song's recordings with their bytes, peaks and sync maps (saved and removed together)
    bundle/                  .groovemate zip import/export (fflate), Groove Studio backup import/export
    export/
      pdf.ts                 PORT of pdf.js: a minimal PDF writer, one JPEG per A4 page (no PDF library)
      printPage.ts           the printed A4 page: margins, print width, which page each line lands on
      import.ts              Song JSON / pasted link → import plan (problems by bar) → projects
      recording.ts           an audio file → Recording (decode check, sha256, peaks, first sync map)
      bundle.ts              .groovemate files (DATA_FORMAT §6): write a song or a library backup; read with the reader rules
      restore.ts             a song read from a file → project and recordings (new ids for "keep both"; the picked copy checked)
  ui/                        Svelte 5 components + thin store adapters; 4 views on hash routes (PLAN.md §3):
                             #/ library, #/song/<id> score (Phase 1), #/song/<id>/setup (Phase 2); practice, stage follow
    library/ (Song Library; exportPdf.ts: PORT of exportPdf.js, a song's printed sheet as a PDF; ExportDialog, SongImport: files and backup; launch.ts: files opened with the installed app; EditSong, filter.ts: rename and folders, All / Favorites / Recently played and search)  setup/ (Song Setup: score, audio, Waveform, sync tools)
    practice/ (Song Practice: ScoreView, PageView, Cursor, Transport, Mixer)  stage/ (Stage Mode)  settings/
  vendor/
    abc2svg-1.js             verbatim from Groove Studio (GPL-2, © Jean-François Moine)
public/samples/              drum samples (OGG + MP3) + CREDITS.md
```

**Dependency rules** (ESLint `no-restricted-imports` per folder, checked in CI):

```
ui ──► core/playback, core/practice, core/storage, core/bundle, core/notation (view data only)
core/playback ──► core/audio, core/sync, core/score
core/sync ──► core/score            core/notation ──► core/score, core/groove
core/score ──► core/groove          core/audio ──► (nothing in core)
core/** ──✗ svelte, ui/**           core/groove ──✗ DOM globals
```

**How the repository plan's engines map to modules** ([docs/repository_plan.md](docs/repository_plan.md) §6):

| Repository plan layer | Modules |
|---|---|
| Presentation (Library · Setup · Player · Stage) | `ui/*` |
| Score Engine (Parse · Expand · Render) | `core/groove` (parse, validate), `core/score` (playback sequence, timeline), `core/notation` (ABC, abc2svg, pagination, highlight map) |
| Audio Engine (Play · Seek · Speed) | `core/audio` |
| Sync Engine (Time ↔ Beat ↔ Bar) | `core/sync` (sync map → TimeMap); the master clock is `core/playback/plan.ts` |
| Practice Engine (Loop · Count-in · Mixer) | `core/practice` (settings, loop ranges, trainer); executed by `core/playback` |
| Storage (IndexedDB · JSON Schema · Audio Blobs) | `core/storage`, `core/bundle`, `schemas/song-v1.schema.json` |

## 4. Time model

| Axis | Unit | Defined by |
|---|---|---|
| **Written position** | (written measure index, tick in measure) | the sheet as printed (each part once, repeat signs) |
| **Played tick** | ticks, PPQ 960, from 0 at the first played measure | `score/sequence.ts`: repeats expanded into a linear list |
| **Media time** | seconds in the recording (or *score seconds* when there is no recording) | `sync/timeMap.ts` |
| **Context time** | `AudioContext.currentTime` seconds | `playback/plan.ts` |
| **Heard time** | context time of the sound currently leaving the speakers | `audio/context.ts` latency probe |

- **Why PPQ 960:** Groove Studio's full-size grids are 32 slots per 4/4 measure (8 per quarter), or 48 with triplets (12 per quarter). 960 divides both, and it matches the alphaTab and OpenVoicing conventions.
- **Without a recording,** media time is "score seconds": the identity sync at the score tempo. Practice without a recording runs through exactly the same pipeline.

### 4.1 Played sequence (repeat expansion)
`sequence.ts` turns an `Arrangement` into a played list:
- `PlayedMeasure[] = {playedIndex, partId, pass, measureInPart, writtenIndex, startTick, lengthTicks, meter}`;
- plus the reverse index `writtenIndex → playedIndex[]`.

Groove Studio only has `part.repeat` (1..8), so v1 expansion is "each part × repeat". The model is deliberately general, with a pass number per occurrence, so voltas or D.S. can be added later using alphaTab's bitmask and jump rules without changing the sync format.

### 4.2 Time map
`TimeMap` is immutable and built once per (timeline, sync map). Its data:
- `ticks: Float64Array`, `media: Float64Array`, strictly increasing;
- `mediaAt(tick)` and `tickAt(media)` use binary search plus linear interpolation, with a hint fast path;
- before the first anchor and after the last, it extrapolates with the nearest segment's slope;
- with a single anchor, the slope comes from the sync map's `originalBpm`;
- in fixed mode, the map is the straight line from `firstDownbeatSec` at `originalBpm` (DATA_FORMAT §3.3), shifted by any pauses from their bars on (`pauses.ts`).

When the sync map is edited, a new `TimeMap` is swapped in atomically.

### 4.3 PlaybackPlan (the single clock)
A plan is an ordered list of segments in context time:

```ts
type Segment =
  | { kind: 'media';   ctxFrom: number; ctxTo: number; mediaFrom: number; rate: number }   // recording/score advancing
  | { kind: 'countIn'; ctxFrom: number; ctxTo: number; clicks: ClickEvent[] }             // recording silent
  | { kind: 'gap';     ctxFrom: number; ctxTo: number };                                  // loop gap (optionally with count-in)
```

- **Mapping:** inside a media segment, `media(ctx) = mediaFrom + (ctx − ctxFrom)·rate`. Combined with the `TimeMap`, this gives the tick.
- **Planning is pure** (numbers in, segments out), so loops, count-ins, seeks and rate changes are unit-tested without audio.
- **Looping:** when the plan reaches the loop end, it appends `[gap?][countIn?] media(from loopStart)`. The recording voice gets `schedule({output: ctxFrom, input: mediaFrom, rate})` for each media segment, so the wrap is accurate to about 2 ms (spike S2). Signalsmith keeps **only one pending change**: each segment is sent by the look-ahead scheduler after the previous one has started, at least 250 ms ahead (≥ `latency()`, 120 ms), never queued in advance.
- **Replanning:** any change while playing (rate, loop bounds, sync edit, seek) cancels scheduled audio after `now + safety` and builds a new plan that starts at the current heard position. The position stays continuous.

### 4.4 Heard position
`heardCtxTime(nowPerf)` = `ctx.currentTime − outputLatency − baseLatency`*, extrapolated to `nowPerf` and smoothed against `performance.now()`. The last non-zero `outputLatency` is kept, because Chromium reports 0 right after `resume`. `getOutputTimestamp()` is **not** used as the source: spike S3 showed WebKit's timestamp leaves out the output latency, while Chromium's and Firefox's include it.

\* **The `baseLatency` term is provisional.** In the headless spike, Chromium's timestamp lag was `outputLatency` + 1.4 ms, not the sum (+5.3 ms), so including `baseLatency` may put the heard time about 4 ms early there. That is inside the 20 ms budget. Whether to include it is decided by the real-device checks in Phase 2; it is one constant, `SUBTRACT_BASE_LATENCY` in `core/audio/output.ts`.

The cursor and page turns use the **heard** time. The scheduler uses **context** time.

The stretcher's own latency (`node.latency()`, 120 ms) needs no compensation: Signalsmith already aligns `output` time to within about 2 ms (spike S2).

A user "audio offset" calibration in ms (Settings) adds to everything, for Bluetooth headphones.

## 5. Score and notation pipeline

```
Groove Studio record (groove | song)
   │ core/groove: parse, normalizeSong (identical validation to Groove Studio)
   ▼
Arrangement ──► sequence.ts ──► PlayedMeasure[] ──► timeline.ts ──► ScoreTimeline
   │                                                   └─ events.ts ─► DrumEvent[] {tick, note, velocity, chokeTick?}
   ▼
notation/abc.ts: writtenGroove → ABC, songAbc(perLine = 4)       (byte-identical to Groove Studio @ 2791d00)
   ▼
notation/abc2svg.ts: new Abc(callbacks).tosvg()
   ├─ img_out            → one <svg> per music line
   ├─ anno_stop          → boxes {type, istart, iend, x, y, w, h, line}
   └─ get_abcmodel       → symbols {istart, time, type, voice}       (verified, spike S1)
   ▼
noteMap.ts: Hands/Feet notes in order ↔ sounding slots → onsets (measure, tick) → SVG boxes;
              measure bands from 'bar' annos joined to bar symbols (istart → time)
   ▼
layout.ts: lines (height from viewBox × scale) → pages for the viewport; measure → (page, line)
```

- **Notation details (Phase 1, `core/notation`):**
  - abc2svg is imported as text (`?raw`, its own lazy chunk) and run once as a function body that returns `Abc`. That is the same as a classic script tag, without touching the DOM, so tests render in Node. Trade-off: `new Function` needs `unsafe-eval`, so it rules out a strict Content Security Policy; moving to a `<script>` tag (or a module wrapper) would lift that.
  - Boxes come in the coordinates of abc2svg's `scale(0.75)` group; `renderAbc` scales them into each line's viewBox.
  - Notes are matched to slots by **order**, voice by voice: Groove Studio writes one note or chord per sounding slot. abc2svg's own times are not linear inside a triplet bar (a beat written as a plain quarter note is shorter than its triplet neighbours), so they only decide bar boundaries. The map also counts drawn notes with no slot, slots with no drawn note, and notes abc2svg puts in another bar (by their own voice's bar times). If any count isn't 0, `exact` is false and the view highlights whole measures instead of notes.
  - A measure has one band **segment** per line it is drawn on: abc2svg wraps a line inside a measure that is wider than the page (dense 12/8 at 560 px).
  - Bar lines are 1.5 wide, the staff lines and stems 0.7 (Groove Studio `a529bf2`): `renderAbc` wraps each bar line in `<g class="bar">` from abc2svg's `anno_start`/`anno_stop`, and the ABC header's `%%beginsvg` adds `.bar .stroke {stroke-width: 1.5}` to every line's SVG.
  - Fixed in Groove Studio `2de5caf` and ported: kick and hi-hat foot (`K=X`) is the chord `[F^d,]`, and inside a bigger chord its length used to stay on its last note only (`[F^d,8A8]`). abc2svg times a chord by its first note, so in a triplet grid (kick before the toms) the chord was drawn as a 1/32 note, the measure came out short and later bars slid onto other lines. Every note of the chord now has its length (`[F8^d,8A8]`).
- **Four measures per row** comes from `songAbc(perLine: 4)`, which already starts each part on a new line. `%%barsperstaff` is *not* used, because it ignores source newlines and would break the part-per-line rule.
  - Part names (Groove Studio `2791d00`): a part played twice gets its name after the `|:`, on its first note, because abc2svg drops text written before a `|:` that follows a `:|`. A name over a measure with stickings is lifted one row.
  - `songAbc(continuous: true)` is Groove Studio's PDF layout: every line holds `perLine` measures and a part may start inside a line (`|:` replaces the barline before it, `:|` + `|:` become `::`). It is ported and golden-tested; the PDF export uses it (the screen sheet doesn't).
- **PDF export** (the library card's Export PDF, as Groove Studio's): the written sheet at 560 px, four measures on every line (`continuous`), each line drawn as an image on a 200 dpi A4 canvas under the title and info line, whole lines to a page, a footer with the page number. Each page becomes a JPEG in a minimal PDF (`core/export/pdf.ts`), so any script in a title prints without fonts and no PDF library is bundled. The file is downloaded.
- **Rendering width:** abc2svg lays out at a fixed `%%pagewidth` (the PDF uses 560). Each line SVG is scaled to the viewport width, so line breaks never depend on window size and the note map stays valid on resize. Only pagination is recomputed.
- **View modes:**
  - **Written** (default) is the teacher's sheet, with repeat signs. The cursor jumps back on a repeat.
  - **Unrolled** renders `playedGroove` with no repeat signs, so the cursor and page turns only move forward.
  - Every part played more than once gets repeat signs (`|:`…`:|`); 3x or more also gets "Play Nx" above them. (Groove Studio draws the signs only for 2x, and a double barline for 3x or more.)
  - **Bar numbers** shown (the counter, "from bar", "Next page", the Loop button) are the sheet's: the written bar, and the pass when the part repeats ("Bar 17 / 58 · 2/3", "Loop 17–20 (2/3)"), from `writtenBarOf` / `barText` / `barRangeText` in `core/score/sequence.ts`. Setup uses the same numbers (its counter, the waveform's bar labels, hover and range, the pauses); the Loop from/to fields, Setup's preview bar and its "Nth bar played" formula count played bars, with the sheet's numbers beside them when the song has repeats.
  - Both use the same note map code. The unrolled view's written index equals its played index.

### 5.1 Cursor, highlighting, page turning
- **Cursor:** one absolutely positioned element per page overlay, moved with `transform` in rAF from the heard tick.
  - x is interpolated between the current and next onset on the same line (abcjs `endX` / alphaTab `onNotesX`); at the end of a line it runs to the bar line.
  - It jumps without interpolating on a line change, a backward jump or a seek.
- **Highlighting** (`highlightMode`, default `measure`):
  - `measure`: a band over the current bar's box from the `bar` annotations;
  - `beat`: that band narrowed to the current beat;
  - `note`: a class toggled on the SVG note boxes of the current onset slice (all lanes sounding at that tick).
  - Updates happen only when the bar, beat or slice changes, using hint-based lookup (O(1) in steady state).
- **Pages:** greedy stacking of whole lines into the viewport height, the same algorithm as Groove Studio's `exportPdf.js` `drawPages`.
- **Page turn rule:**
  - Look ahead from the heard tick by `anticipation` (default 1 beat, configurable 0–2 bars).
  - If the next *played* measure within that window sits on another page, show that page.
  - This handles repeats that jump to an earlier page.
  - "Half-page turn" (swap the top rows first) is an option (Phase 4).
- **Full screen:** Fullscreen API plus Screen Wake Lock, re-acquired on `visibilitychange`, with keyboard transport.
- **As built (PR 3C):**
  - `core/notation/follow.ts` (pure, unit-tested): the cursor x from a written measure and tick (onset to onset on a line, then to the bar line); the beat band (the bar's band between the cursor at the beat's start and end); the onset sounding (the last at or before the tick); and `followPage`, the page rule.
  - The cursor, beat band and note boxes are overlays on each line (like the bar band), redrawn from `positionAt()` in the rAF loop. Note mode needs `map.exact`; otherwise it highlights the bar.
  - **Page rule:** the anticipation is at most one bar, so only the *next* played bar (the loop's first at its end) is looked at. When it is due and on another page, that page is shown, and the line being played stays on screen until the music leaves that line (`carry`; in its own place since Phase 4); a page of one line is shown alone, as there is no room for both. Otherwise the line heard is kept on screen. The rule runs only when the bar or the bar due changes, so paging by hand while playing is left alone until then.
  - "Next page: bar N" in the page's bottom corner, where a carried line can't push it out of view: the first bar to be played, in played order and around a loop, that is on no line shown.
  - Keys (§8 of PLAN): `←`/`→` move by bar (playing, from there; a bar outside an enabled loop turns it off, as a click does; playing, it restarts there with the count-in, as a click does), `↑`/`↓` and PageUp/PageDown by page, `Home` back to the start (the loop's start when looping), `End` the last page.
  - Telemetry for the e2e test: when a test sets `globalThis.grooveMateFollowLog = []`, the view adds what each frame shows (heard tick, bar, lines on screen, cursor).
- **As built (Phase 4, Stage Mode):**
  - A mode of the Score view (`stage`), not a route: the same engine and follow state, so going in and out never stops the music. The Stage button or `F` enters; `Esc`, `F`, Exit or leaving full screen leaves.
  - Full screen on the view's root (`requestFullscreen`); if it is refused (in a frame), Stage still shows, in the window. `ui/stage/wakeLock.ts` holds a Screen Wake Lock while in Stage and asks again on `visibilitychange`.
  - The header is replaced by one line: title, part and pass ("Chorus 2/3"), ♩ = BPM as heard (the recording's tempo or the score's, times the speed), bar, page, and a dot per beat (the first accented; the countdown in a count-in).
  - **Slots** (`shownLines`, in both views): the lines on screen are the page's, and a line from elsewhere takes the place of one of them. The carried line keeps its place from its own page; after a shorter page (the last) the places between are left empty, so it stays in its row. It is not carried into the place of the next line (a repeat or loop jumping back to a line in the same row on another page): the next line is shown there. So that this hides as little as possible, such a turn waits for the bar's last beat whatever "Turn early" says (`dueLine`): the line played stays on screen until then, and the next line still comes a beat early. At most one beat of the bar played is off screen. With "Half page" (`practice.pageTurn`), once the line played is in the page's bottom half, the top half shows the top half of the page the music goes to next, if the line it goes to is in that half; a jump back into a page's bottom half turns the whole page. The wake lock never has two requests on their way (the first one's lock would be kept after Stage). In Stage every row has the height of the tallest line, so a line put in another's place moves nothing; the e2e test checks that the bar being played never moves, frame by frame.

## 6. Audio engine

**Graph:**
```
          ┌─ RecordingVoice (SignalsmithStretch worklet) ─ gain(recording) ─┐
ctx ──────┼─ Sampler voices (AudioBufferSourceNode → gain(velocity)) ─ gain(drums) ─┼─► master ─► destination
          └─ Click voices ───────────────────────────────── gain(click) ─────┘
```

- **One AudioContext,** created and `resume()`d synchronously inside the first user gesture (Safari rule).
- **Decoding:**
  - Decode in a throwaway `OfflineAudioContext`, after `arrayBuffer.slice(0)`, because decoding detaches the buffer.
  - Send the channels to the worklet with `addBuffers`, then drop the main-thread copy. Peaks are computed first, in a worker.
- **Sampler:**
  - Groove Studio's raw samples are fetched and decoded once, keyed by the MIDI note numbers in `core/groove/constants.ts`. They are the bytes Groove Studio's soundfont plays (checked by hash); they are fetched and decoded (in a throwaway 48 kHz `OfflineAudioContext`) when the score opens, so Play only has to resume the context.
  - Velocity is a gain: MIDI.js plays a note at 2·velocity/127, Groove Mate at velocity/127 (same balance, 6 dB of headroom). The custom notes (accents 22/108, flam 107…) are their own samples at velocity 85, as in Groove Studio.
  - An open hi-hat (46) is choked by the next hi-hat or hi-hat foot: a 200 ms linear fade, stopped at 300 ms (MIDI.js note-off). Drag (103) uses `Drag.ogg`; Groove Studio has no drag sound and stays silent.
  - **Timing differs from Groove Studio on purpose:** ticks are exact (its MIDI writer rounds triplet slots to 10.666/128 of a quarter, and every measure after the first is one MIDI tick short because of a spacer note). The golden test (`tests/unit/events.test.ts`) checks notes, velocities, order and times against the original within that rounding.
  - OGG is used. One OGG is test-decoded at start-up, and the MP3 set is used if it fails (spike S4; real Safari is checked in Phase 2).
- **Scheduler:** a 25 ms `setInterval` in the main thread. Drum and click sounds use a 150 ms horizon; the recording voice uses its own horizon of at least 250 ms (≥ Signalsmith's `latency()`, 120 ms; spike S2).
  - Each tick it extends the plan and turns ticks in `[horizonFrom, horizonTo)` into `source.start(ctxTime)` calls.
  - It also calls `recordingVoice.schedule(...)` for new media segments, one at a time: a segment is sent only after the previous one has started (Signalsmith keeps one pending change).
  - A drum or click hit more than 30 ms late (a throttled timer) is dropped, not played at once, so missed hits never pile up.
  - At the natural end, scheduling stops and the last notes ring out; Stop silences at once (10 ms fade).
  - A clock that doesn't move is reported ("The audio output is not running") instead of leaving playback on its first bar: after about 5 s if it never started (an output can take 1–2 s to open, Bluetooth more), after about 2 s if it stopped.
  - `grooveMateAudio()` in the browser console gives the state for bug reports and the real-device checks: context state, clock, latencies, samples, late hits dropped. A failing playback e2e check prints it.
  - **Any `schedule()` call deletes the pending one.** A rate change, seek or sync edit therefore deletes a pending loop seam, so replanning always re-sends the next seam after its own change has started.
  - If the window is in the background, timers throttle: the horizon grows to 1 s while `document.hidden`, which is fine because nothing visual is needed.
- **Drum guide over a recording:**
  - Guide events are placed at `mediaAt(tick)`, so they follow the recording's tempo drift.
  - They are muted by default; the guide is for checking sync.
- **Click:** on beats from the timeline's beat grid (dotted quarters in compound meters, as in Groove Studio), mapped through the `TimeMap`.

### 6.1 Count-in
- **Length:** one bar at the meter of the start position, extended to the beat the start falls on (alphaTab `CountInPlanner` rule).
- **Click spacing:**
  - With a recording, the spacing is the **local** beat period from the `TimeMap` around the start tick, divided by rate. (OpenVoicing uses the nominal tempo, which is wrong for a recording; steminize uses the local period.)
  - Without a recording, it is the score tempo.
- **Option "lead-in from recording":** instead of clicks, start the recording N beats early. This is useful when the song has an intro. (Not built: PR 3B is clicks only.)
- **As built (PR 3B):** a `countIn` plan segment before the first media segment (and before each pass of a loop, when asked). The clicks use their own `count` bus at the click's volume, so they sound even when the click is off. The local beat is the start bar's length in the time map divided by its beats. While it plays, `positionAt()` gives the beats left, and the bar indicator shows "Count-in 4, 3, 2, 1".

### 6.2 Loops
- A loop is a range of **played measures** `[fromPlayed, toPlayed]`. On a written sheet, picking a measure in a repeated part selects its first occurrence, and Alt-click picks the occurrence under the cursor.
- Converted to media seconds through the `TimeMap`, so the wrap is sample-accurate (§4.3).
- **Options:** gap between passes (s), count-in each pass, speed trainer (start %, step %, every N passes, target %). This is a port of Groove Studio's `tempoStages`/`progressAt`, applied to *rate* when there is a recording.
- **As built (PR 3B):**
  - **Picking bars:**
    - A click on a bar picks its played measure. In the Written view that is the pass now playing in that part, or the first pass when stopped (Alt-click is not used); in the Unrolled view it is the bar itself (`core/score/loopRange.ts`, unit-tested).
    - Shift+click loops from the bar clicked before. "From/to" use played bar numbers. `L` turns the loop on or off; with none set, it loops the bar heard.
    - A click outside an enabled loop turns it off and plays from there.
    - The loop is saved as `MeasureRef`s and resolved again when the song opens.
  - **Adding passes:** the controller adds the next pass (`appendPass`: [gap][countIn] media) 1 s before the seam. The recording gets one `schedule()` per pass, at the seam, sent once the change before it has started (S2).
  - **Gaps:**
    - A gap is 0, or 0.5–4 s.
    - In a gap or count-in, the recording is not stopped: a stopped Signalsmith voice fades out over the seam (the bar after the loop leaked through, at 0.6 of full level) and fades back in after the gap.
    - Instead, the wrap jumps the recording to the gap's length *before* the loop start, and a gain gate after the voice mutes it, with sample-accurate 5 ms ramps (`muteRecording`). It then runs into the pass with no restart.
  - **Seams without a gap:** Signalsmith crossfades the old and new positions for a few ms, so the seam's downbeat is a blend of the two. The next bar is the loop's alone.
  - **Media ends:** a media segment keeps its media end (`mediaTo`) instead of working it out from context times. A rounding error there let the bar after the loop sound together with the wrap (found by the unit test).
  - **Changes while playing:**
    - Setting or clearing a loop around the bar heard carries on (`continueTo`), and only the end moves; a loop elsewhere starts at once. In a gap or count-in (`L` just before a seam), the pass it leads to carries on instead.
    - A speed change (one rule, `replanRate`): if the scheduler hasn't reached the next segment and it comes no later than a change in the current one could (250 ms after that segment's own change has started), that segment and the rest of its pass are rebuilt at the new speed (`reratePass`). That covers a change still waiting (a held key), and the next pass, its gap and its count-in (respaced). Otherwise the current segment changes 250 ms on, and the passes added after it are dropped and added again. The recording's change replaces Signalsmith's pending one when that belonged to what was dropped (a wrap sent 1 s ahead); a wrap whose seam is still more than 120 ms ahead is kept as the wrap, at the new speed.
    - The recording's mutes are a list the controller keeps and sends whole (`setRecordingMutes`), so a gap already under way can end at the moved start of its pass.
    - A click on a bar with passes inside the loop picks among those passes (the one playing, else the first). A gap picked with no loop is only saved, for the next loop. Play reads the loop after the audio has started, so a loop set meanwhile counts.
    - A speed change follows the 3A rules. 100 ms before a seam, the wrap (already sent) lands on time and the new speed starts 250 ms after it.

## 7. Playback state machine

```mermaid
stateDiagram-v2
  [*] --> Empty
  Empty --> Loading: OPEN_PROJECT
  Loading --> Stopped: LOADED
  Loading --> Error: FAIL
  Error --> Loading: OPEN_PROJECT
  Stopped --> CountingIn: PLAY [countIn > 0]
  Stopped --> Playing: PLAY [countIn = 0]
  Paused --> CountingIn: PLAY [countIn > 0]
  Paused --> Playing: PLAY [countIn = 0]
  CountingIn --> Playing: plan reaches first media segment
  CountingIn --> Paused: PAUSE
  Playing --> Paused: PAUSE
  Playing --> Stopped: END [no loop] / STOP
  Paused --> Stopped: STOP
  Playing --> Playing: SEEK / SET_RATE / SET_LOOP / SYNC_CHANGED (replan)
  Stopped --> Stopped: SEEK / SET_* (no audio)
  Playing --> Loading: OPEN_PROJECT / SET_RECORDING
```

- **State:** `{status, positionTick (when not playing), source: 'recording'|'score', loop, rate, countIn, mix, mode}`.
- **Modes:** `mode ∈ 'practice' | 'syncEdit' | 'tapSync'` is orthogonal. In `tapSync`, Space/T taps record the **heard media time at the key event's `timeStamp`**, converted through the plan. That removes OpenVoicing's 50 ms staleness.
- **Pause** (PR 3A) keeps the start of the beat being heard as `resumeTick`: Play carries on from there, Stop goes back to `startTick` (the bar Play started from), and picking another bar forgets the pause. Setup keeps Play/Stop: placing bars wants a fresh start.
- **Loops and count-in** (PR 3B) are part of the plan (§4.3, §6.1, §6.2). The `CountingIn` state above is not a status of its own: the snapshot stays `playing`, and `positionAt()` reports the count-in. Setup turns both off: placing bars wants the song as written, at once.
- **Speed** (PR 3A): `setRate()` cuts the plan at a moment 250 ms after the last change (or now), and the media carries on from there at the new rate (`changeRate`, pure). The drums and click already sent (150 ms ahead) keep their times; the recording's change is queued and sent to Signalsmith once the change before it has started (one pending change, S2). A recording that plays without Signalsmith (no AudioWorklet) stays at 100%, with a notice. The UI offers 50–150% (presets and 1% steps); 25–150% is stored. Above 100% (`RECORDING_MAX_RATE`) a recording is silent: the media segments faster than that are added to its mutes (`setMutes`, joined with the gaps' by `joinSpans`), and the drum hits in them go to the `guide` bus, which has the drums' volume whatever the drums switch, so the drum guide stands in. Signalsmith still runs at that rate, muted, so the recording is in place when a later pass or change is at 100% or below. A change still ahead of the scheduler (nothing sent from it yet) takes a newer step instead of adding another 250 ms later, so a held `+` or `-` key never piles changes up: one change per 250 ms at most, the last within about 0.3 s of the last press.
- **Volumes** (PR 3A) are slider positions (0–1, saved in `practice.mixer`); a bus's gain is the square, so the slider's travel sounds even.
- **Commands** are methods on `PlaybackController` (`play()`, `pause()`, `seekTick()`, `seekMedia()`, `setLoop()`, `setRate()`, `setSync()`…). Each method is one transition function, so there are no hidden flags.
- **For the UI:** `controller.subscribe(fn)` gives a snapshot store (status, loop, rate…), and `controller.positionAt(performance.now())` is pulled in rAF by the components that animate.
- **Errors:** audio decode, worklet load and storage quota go to `Error` with a user-readable message. Worklet failure falls back to `AudioBufferSourceNode` at rate 1 with a banner ("slow-down unavailable").

## 8. Data flow (open a project and play)

```
UI open ─► storage.loadProject(id) ─► project {scoreRecord, recordings[], sync, practice}
       ─► groove.normalize ─► score.timeline ─► notation.render ─► layout (pages)
       ─► storage.loadAudioBlob ─► audio.decode (Offline ctx) ─► recordingVoice.addBuffers ; peaks (worker, cached)
       ─► sync.resolve(syncMap, timeline) ─► TimeMap
PLAY   ─► controller: plan(countIn, from tick) ─► scheduler loop ─► audio nodes
rAF    ─► controller.positionAt(now) ─► {tick, media, playedMeasure, page} ─► cursor/highlight/page view
```

## 9. Persistence

- **IndexedDB** database `groove-mate`, never `groove-studio` (same origin on GitHub Pages; see DATA_FORMAT §5). One connection is kept open; when a newer version of the app opens in another tab, it is closed and the page asks for a reload (an older tab blocking an upgrade gets a message too, and the open waits). `navigator.storage.persist()` is requested when the first recording is added.
- **Audio** is stored as `Blob`s with their original bytes (no re-encode). Peaks are cached per recording.
- **Writes:**
  - debounced at 300 ms, and flushed on `visibilitychange`/`pagehide`;
  - a sync edit is one transaction (map + undo cursor).
- **Score source:** the Groove Studio record is stored as Groove Studio's own restore produces it (DATA_FORMAT §1, principle 2), and Groove Mate data sits beside it, never inside it. That keeps the score importable back into Groove Studio.

## 10. Performance budgets

| Item | Budget |
|---|---|
| Render a 200-block song (abc2svg + note map) | < 300 ms on a 2022 laptop |
| rAF work while playing | < 2 ms per frame (lookup is hint-based, DOM writes only on change) |
| Cursor vs heard audio, score-only | ≤ 5 ms (measured via the plan, see PLAN.md) |
| Cursor vs heard audio, recording | ≤ 10 ms plus anchor error |
| Loop wrap | sample-accurate (one render quantum) |
| Decode + peaks for a 5 min track | < 3 s; peaks cached afterwards |
| Memory | about 115 MB per 5 min stereo 48 kHz in the worklet (acceptable on desktop; documented limit 20 min) |

## 11. Security and privacy

- **No network calls** except fetching the app's own assets. Audio never leaves the device.
- **Bundle import:**
  - validate the manifest;
  - cap file sizes;
  - ignore unknown entries;
  - reject paths with `..` or a leading `/`;
  - never evaluate content.
- **Groove titles** are rendered as text: ABC annotations are escaped as in Groove Studio, and SVG from abc2svg is inserted only from our own generated ABC.

## 12. Desktop-first PWA

**Manifest** (`public/manifest.webmanifest`):
- `name`/`short_name` "Groove Mate", `display: "standalone"`, `start_url: "./#/library"`, `scope: "./"`, a dark `theme_color`/`background_color`;
- icons at 192/512 px, plus a maskable icon;
- every URL is relative, because GitHub Pages serves the app under `/<repo>/`.

**Service worker** (`src/sw/service-worker.ts`, built to `sw.js` at the app root):

| Request | Strategy | Why |
|---|---|---|
| `index.html` / navigation | network first; offline, this build's **precached** `index.html` (fetched pages are never written to the cache) | online users always get the latest deploy. Re-caching would store a new deploy's page, which points at assets only the waiting new worker has, so the app would open blank offline |
| hashed build assets (`assets/*-[hash].*`) | precached at install, cache-first | immutable by name |
| `samples/*`, `abc2svg-1.js`, icons, manifest | precached, cache-first | needed offline; versioned by the cache name. Both sample sets (OGG and the MP3 fallback, about 0.6 MB together) are precached for now; precaching only OGG and fetching MP3 on demand is an option if the install grows |
| anything cross-origin | not handled | the app makes no third-party requests |

- **Precache list:** `scripts/build-sw.ts` runs after `vite build`. It lists every file in `dist/` (except `sw.js`, `.vite/` and source maps), so nothing can be forgotten. It compiles `src/sw/service-worker.ts` to `dist/sw.js` with that list and a build id (a hash of the files' paths and bytes) injected. The cache name is `groove-mate-<build id>`; `activate` deletes older caches.
- **Updates:**
  - A new worker waits.
  - The app shows "Update available: reload" and **never reloads during playback or with unsaved sync edits**.
  - When the user accepts, the app sends `SKIP_WAITING`. Every open tab gets `controllerchange` and reloads **only if that tab allows it** (`setReloadAllowed`, a reactive store). A busy tab keeps its banner, and its Reload button reloads straight into the already-active version.
- **Registration:** only in production builds. The dev server and the normal e2e tests run without a service worker.

**Desktop-specific features** (progressive enhancement, Phase 5):
- **File handling:** `file_handlers` for `.groovemate` and `.json` via `launchQueue`, so double-clicking a song file opens it in the installed app. Chromium only; elsewhere the import button and drag and drop do the same.
- **Window title:** set per song ("Rock Song · Groove Mate").
- **Storage:** `navigator.storage.persist()` is requested when the first recording is added (installed apps are granted this more readily), and `storage.estimate()` is shown in Settings.

**Installation by browser:**
- Chrome/Edge: install prompt or menu.
- Safari on macOS: File → Add to Dock.
- Firefox: no install, but offline still works in a tab.

**What offline covers:** the whole app, the drum samples and abc2svg (precached); songs, audio, peaks, sync and settings (IndexedDB). There is no online-only feature in v1.
