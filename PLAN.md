# Groove Mate: development plan

> **Your music. Your score. Your tempo.**
> Desktop-first drum practice. **Svelte + TypeScript + Vite + desktop-first PWA** (decided 2026-12-13). Local-first, independent repository.

Status: **Phases 0–5 (v1.0) are built, and most of Phase 6** (2026-12-17). Phase 6 so far: the speed trainer (#35), practice history (#36), several audio tracks (#37), levels (#38), speed above 100% with drums and click only (#39) and the second screen (#40). Still open in Phase 6: several sync anchors, automatic beat detection, and (to decide) score corrections. Phase 5 came in two PRs, files and backup (5B, #33) and the library (5A, #34). Phase 4, Stage Mode, came in one PR (#31), with a fix for a page turn that would hide the line played (#32). Phase 3 came in three PRs: speed, volumes and pause (#21), count-in and loops (#22), following the music (3C). Phase 0 and Phase 1 are done; the app is live on GitHub Pages. Phase 2's code and tests are done (PRs #9–#11); its real-device checks were done by ear (the measured latency check was skipped). The triplet work (`docs/plans/tuplets.md`) is done (#13, #14, #16; the rest of its plan was dropped with #15). Since then: the 1/48 chord fix and bolder bar lines (#17), part names after `|:` and the continuous sheet (#18), and Export PDF from a song card (#19, a Phase 5 item done early). After Phase 3, Setup got a zoomable waveform with a time scale and a drum lane to drag the score into place, fixed-tempo pauses, and a count-in bar before bar 1 (#24–#30).

**Sources:**
- the repository plan, [docs/repository_plan.md](docs/repository_plan.md), written when the project was still called "Groove Player" and now **renamed Groove Mate** everywhere (`groove-mate` in ids, package and database names);
- the research task;
- the findings in [RESEARCH.md](RESEARCH.md).

**Details live in:**
- [ARCHITECTURE.md](ARCHITECTURE.md): engines, clock, state machine;
- [DATA_FORMAT.md](DATA_FORMAT.md): Song JSON, sync, settings, bundles;
- [THIRD_PARTY.md](THIRD_PARTY.md): licenses.

---

## 1. Goal and the first scenario

Groove Mate lets a drummer practise **whole songs** against the **real recording**, reading interactive drum notation that highlights the current bar and turns pages by itself. It runs on a laptop, a TV or an external screen. There is no account, no server and no subscription.

**The MVP is done when this works:**
1. The teacher's PDF is transcribed (by ChatGPT, outside the app) into a **Song JSON** file.
2. That file is imported into Groove Mate, and the MP3 is added.
3. The original BPM and the first downbeat are set.
4. Ronnie sits at the kit and plays along with the real song, while the score on the TV turns pages automatically.

**Core goals** (from the repository plan):
- Play along to real songs.
- Teacher's simplified arrangements, not only the original drum part.
- A clear score on a large screen.
- Highlight of the current bar, beat and note.
- Local storage and offline use.

### Relationship to Groove Studio

| | Groove Studio | Groove Mate |
|---|---|---|
| Purpose | Create & Learn | Practise & Perform |
| Devices | phone, tablet | computer, large screen |
| Score editing | full editor | none in v1 (fix scores in Groove Studio) |
| Backing track | — | core feature |
| Audio sync | — | yes |
| Pagination | PDF | live and interactive |
| Repository | existing | new (this one) |

**Exchange format.** The two apps share a **Song JSON format, not an architecture.** That format is Groove Studio's existing song record, which its backup already exports, so Groove Studio needs **no change** for v1 (§4).

---

## 2. Changes from the repository plan, and why

Most of the repository plan is kept as written: the four pages, the UX, keyboard shortcuts, non-goals, roadmap order and acceptance tests. These points change, because the research found a concrete reason:

| Topic | Repository plan | This plan | Why |
|---|---|---|---|
| **Name** | Groove Player | **Groove Mate** | Renamed |
| **Stack** | Vanilla JS, one HTML file per page | **Svelte 5 + TypeScript + Vite, as a desktop-first PWA**: one page with 4 views (hash routes), installable, works offline | **Decided** (2026-12-13). TypeScript matters most for the data contracts and the timing code; Svelte keeps the reactive UI (setup, mixer, sync editing) small. |
| **PWA timing** | Offline + installable in Phase 5 | **Installable app shell with an offline cache from Phase 0**; Phase 5 proves offline for whole songs and adds file handling | A PWA is part of the stack, so it is built and tested from day one. Groove Studio learned that a service worker added late breaks in subtle ways. |
| **Song JSON** | A new schema (`hiHat: [0,2,4…]` step indices) "that must become compatible with Groove Studio" | **Groove Studio's existing song record**, documented as JSON Schema `schemas/song-v1.schema.json` | It is already the compatible format: every note type (ghost, open hi-hat, accent, flam, toms, crashes, stickings) is covered, Groove Studio imports it today, and there is no converter to keep in step. The tab strings (`H=\|x-x-x-x-\|`) are also easy for ChatGPT to write. |
| **Audio playback** | `HTMLAudioElement` + `playbackRate` + `preservesPitch`; master clock = `audio.currentTime` | Recording played through **Web Audio with Signalsmith Stretch** (pitch-preserving). The master clock is still the recording position, but it is **computed exactly from the AudioContext clock**, not polled | `audio.currentTime` updates at only 4–66 Hz, its loops jump late, and drum or click sounds can't be sample-aligned to it. Keeping it would mean alphaTab's clock-smoothing code. The repository plan's principle (the music is the only master clock) is kept. Fallback if the Phase 0 spike fails: `HTMLAudioElement` plus that smoothing. |
| **Waveform** | WaveSurfer.js or Canvas | **Own Canvas** | WaveSurfer can't draw a bar grid from sync points, has no snapping and no exact loops, and wants to own playback. |
| **Storage timing** | IndexedDB in Phase 5 | **Basic IndexedDB from Phase 1** | "Refresh the browser and nothing is lost" should hold from the first usable build. Phase 5 adds library management, backup and PWA. |
| **Sync accuracy target** | ≤ 50 ms | **≤ 20 ms end-to-end on test audio, ≤ 5 ms inside the engine** | Drummers hear flams at about 20–30 ms. 50 ms is too loose to catch real bugs. |
| **Sync anchors** | `{bar: 17, time}` | `{partId, pass, measure, offsetQuarters, timeSec}`, shown in the UI as a bar number | A plain bar number is ambiguous with repeats and breaks when the teacher edits the score. |
| **Groove Studio code** | "reuse if possible" | **Port the pure modules to TypeScript, with tests proving identical output** against the original JS | Verified during research: these modules define the format and the ABC output. |

---

## 3. Pages and UX

The design is a dark interface around a light, high-contrast score. Four views:

| View | Responsibility | Key elements |
|---|---|---|
| **Song Library** (home) | manage, import, search | Song cards (title, artist, BPM, bars, duration, sync status: *Audio synchronized / Not synchronized / Score only*). + Import Song. Search; All / Favorites / Recently Played; folders. Rename, duplicate, delete, export, backup & restore. |
| **Song Setup** | score, audio, sync | **Drum Score** panel: file, total bars, time signature, warnings from validation. **Audio Track** panel: file, duration, size, waveform, preview. **Synchronization**: Original BPM (decimals, e.g. 119.85), First Downbeat (s), **Tap Tempo**, **Set First Downbeat** (tap while listening), ±10 ms nudge, "Preview bar N → expected timestamp", **Preview with Click**. "Save & Practice". |
| **Song Practice** | daily practice | Score (4 bars per row, page *n / m*), bar *x / y*, "Next page: bar N", time / duration, speed presets 50/60/75/90/100/125/150% plus fine adjustment (above 100%, drums and click only), rows per page (auto or fixed), **Mixer** (Song / Drums / Click), Highlight mode, Count-in, Auto page turn, loop from/to bar, Stage button. |
| **Stage Mode** | playing at the kit | Full screen, only the score plus title, ♩ = BPM, current part name, bar *x / y*, page *n / m*. Large beat indicator, count-in countdown, auto page turn, optional next-page preview, Wake Lock. `Esc` exits. |

- A song doesn't need audio. **Score-only practice** uses the drum sampler and click on the Web Audio clock.
- Stage Mode starts as a full-screen mode of Practice. **Dual Screen** (control on the laptop, score on the TV): "Second screen" in Practice (Phase 6).
- **The 4 views share one engine instance,** so switching Practice ↔ Stage never stops playback.

---

## 4. Song JSON and the teacher workflow

```
Teacher's PDF ──(ChatGPT, outside the app)──► Song JSON ─┐
Groove Studio ──(Backup / export)──────────► Song JSON ──┼─► schema validation ─► repeat expansion
Groove Scribe link ──────────────────────────────────────┘    ─► ABC generation ─► abc2svg ─► paginated score
```

- **Song JSON v1** is a Groove Studio backup file containing one or more song records:
  - `{"kind": "groove-studio-backup", "schemaVersion": 1, "grooves": [ …song records… ]}`;
  - every block holds a Groove Scribe tab string, for example `?TimeSig=4/4&Div=16&Measures=2&H=|x-x-x-x-x-x-x-x-|…&S=|----o-------o---|…&K=|o-------o-------|…`;
  - full rules are in DATA_FORMAT.md §2.
- **Artist and arrangement** ("Teacher's version") are Groove Mate metadata, stored in the project next to the song, because Groove Studio would drop extra fields.
- **Deliverables for the ChatGPT workflow:**
  - `schemas/song-v1.schema.json`;
  - `examples/*.json`;
  - `docs/song-json-guide.md`: a short, prompt-ready guide (lane letters, symbols, parts and repeats, a worked example) that you can give ChatGPT together with the teacher's PDF.
- **Import:**
  - every import is validated;
  - problems are listed per part and bar ("Verse, bar 3: 9 steps, expected 8"), never dropped silently;
  - fixes are made in Groove Studio, which can then export a new Song JSON.

---

## 5. Technical summary

Full design: [ARCHITECTURE.md](ARCHITECTURE.md). In short:

- **The six layers from the repository plan:**
  - **Presentation** (Library, Setup, Practice, Stage);
  - **Score Engine** (parse, expand, render);
  - **Audio Engine** (play, seek, speed);
  - **Sync Engine** (time ↔ beat ↔ bar);
  - **Practice Engine** (loop, count-in, mixer);
  - **Storage** (IndexedDB, schema, audio Blobs).
- **Engines are plain TypeScript with no Svelte inside,** so the UI never schedules audio itself.
- **One master clock:** the recording position, derived from `AudioContext.currentTime`. Without audio, the Web Audio clock at the score tempo is used.
  - Highlighting reads the position in `requestAnimationFrame`.
  - Drum and click sounds use look-ahead scheduling (25 ms tick, 150 ms horizon).
- **Fixed-BPM sync:** `beats(t) = (t − t₀) · BPM / 60`, counted in the song's beat unit.
  - Compound meters (6/8, 9/8, 12/8) count dotted quarters, as in Groove Studio.
  - Bar and beat come from the played sequence, not from `floor(b/4)`, so repeats and odd meters work.
- **Repeats** are expanded into a played sequence `{playedBar, partId, pass, measure, writtenBar}` without copying the notes.
- **Audio files** are stored as Blobs in IndexedDB, never base64 in JSON.
- **Desktop-first PWA:** installable from Chrome/Edge (and "Add to Dock" in Safari on macOS), opens in its own window, and works offline.
  - A small hand-written service worker caches the app; its file list is generated from the Vite build.
  - Songs and audio already live in IndexedDB, so they work offline too.
  - Design: ARCHITECTURE.md §12.

---

## 6. Repository layout

```
groove-mate/
├── index.html                    single page; views: #/library  #/setup/<id>  #/practice/<id>  (+ Stage = full screen)
├── public/
│   ├── manifest.webmanifest      PWA manifest (name, icons, display: standalone, file handlers)
│   ├── icons/                    app icons (incl. maskable)
│   └── samples/                  drum samples (from Groove Studio) + CREDITS.md
├── scripts/
│   ├── build-sw.ts               post-build: compiles the service worker with every dist/ file precached
│   ├── check-licenses.ts         post-build: bundled packages must be on the license allow-list
│   └── icons/                    logo.png + render.py (renders public/icons)
├── src/
│   ├── sw/service-worker.ts      hand-written service worker (precache + page/asset rules)
│   ├── pwa/                      service worker registration, update flow, reload guard, storage persistence
│   ├── core/                     framework-free TypeScript engines
│   │   ├── groove/               ported Groove Studio modules (URL format, song model, validation)
│   │   ├── score/                score engine: playback sequence, timeline, drum events
│   │   ├── notation/             ABC generator, abc2svg wrapper, note map, pagination, highlight
│   │   ├── audio/                audio engine: context, recording voice, drum sampler, click, mixer
│   │   ├── sync/                 sync engine: fixed BPM + anchors, time maps, tap tempo
│   │   ├── playback/             master clock plan, look-ahead scheduler, controller (state machine)
│   │   ├── practice/             practice engine: loops, count-in, speed, settings
│   │   ├── storage/              IndexedDB: song library, audio Blobs, sync, settings
│   │   └── bundle/               .groovemate files, Groove Studio backup import/export
│   ├── ui/                       Svelte views: library/ setup/ practice/ stage/ + waveform, mixer…
│   └── vendor/abc2svg-1.js       abc2svg 1.3.2, verbatim (GPL-2)
├── schemas/song-v1.schema.json
├── examples/                     example Song JSON files
├── docs/                         song-json-guide.md, testing.md, repository_plan.md, handoff
├── tests/                        unit/, reference/ (pinned Groove Studio JS), fixtures/, e2e/
├── LICENSE  README.md  PLAN.md  ARCHITECTURE.md  DATA_FORMAT.md  RESEARCH.md  THIRD_PARTY.md
└── .github/workflows/            ci.yml (check + e2e), pages.yml
```

---

## 7. Roadmap

A phase may be delivered as several PRs. Each one is self-contained: CI green, reviewed, docs updated where reality differed, and merged by you.

A phase is **done** when its "Done when" list is met, followed by a demo to you.

Sizes are rough, and will be re-estimated after the Phase 0 spikes.

### Phase 0: Foundation (S)

- [x] Independent repository: Vite + Svelte 5 + TypeScript (strict) scaffold, ESLint (engine/UI boundary rules), Prettier, Vitest, Playwright, CI, and a GitHub Pages deploy of an empty shell.
- [x] **PWA shell:**
  - `manifest.webmanifest`, icons, `display: standalone`;
  - the service worker with a generated precache list, and an "update available, reload" prompt that never interrupts playback;
  - `requestPersistentStorage()` helper ready; it is called in Phase 2, when the first recording is added (ARCHITECTURE §12).
- [x] Define the Song JSON schema (`schemas/song-v1.schema.json`) and write `docs/song-json-guide.md`.
  - The guide's worked example is tested like the examples.
- [x] Add example songs (`examples/`):
  - basic rock beat;
  - song with Intro / Verse ×2 / Chorus / Fill;
  - a 6/8 song;
  - a "teacher's arrangement" with ghost notes, open hi-hat and accents.
- [x] Groove Studio reference harness: its 8 import modules copied verbatim into `tests/reference/groovestudio/` (commit `7931695`), loaded in Node by the tests.
- [x] Licenses and reuse verified (THIRD_PARTY.md). Open decisions in §13 settled.
- [x] License allow-list check: every build fails if a bundled package's license is outside THIRD_PARTY.md §5.
- [x] **Spikes** (throwaway branch `spike/phase0`, pushed but never merged; results in RESEARCH.md §7):
  - **S1:** abc2svg 1.3.2 gives a time for every note: yes, and every note joins its SVG box.
  - **S2:** Signalsmith timing and loop accuracy: within about 2 ms, clean seams. Rule: only one pending `schedule()` change at a time.
  - **S3:** latency reporting in Chrome, Firefox and Safari: all report it, but `getOutputTimestamp()` differs, so the heard time uses `outputLatency` instead (ARCHITECTURE §4.4).
  - **S4:** Safari decodes the OGG samples: yes in WebKit, with the MP3 set as a fallback.
  - S2–S4 ran in headless browsers; the real-device checks are in Phase 2.

**Done when:**
- The shell is live on GitHub Pages.
- It installs as an app in desktop Chrome/Edge and reloads with the network off (Playwright PWA test).
- A new deploy shows the update prompt instead of silently swapping code.
- Every example validates against the schema **and** is accepted unchanged by Groove Studio's own import code (pinned reference copy).
- Spike results are recorded in RESEARCH.md.

### Phase 1: Score Viewer (M)

- [x] Port the Groove Studio pure modules to TypeScript, with their tests. (The MIDI writer followed in Phase 2 as `core/score/events.ts`; `studio/practice`, the speed trainer, waits for Phase 6.)
  - Done for the song model (`src/core/groove/`: parsing, `normalizeSong`, backups, links). Golden tests compare it with the pinned originals on a seeded corpus of 1,500 queries, 400 songs and 150 backups.
  - Done for the ABC writer (`src/core/notation/abc.ts`), see below.
- [x] Import Song JSON: file picker, drag and drop, pasted Groove Scribe link (or a bare `?TimeSig=…` query).
- [x] Validate the score data, with a readable per-bar error report.
  - The check (`src/core/groove/validate.ts`) reports every block Groove Studio would drop, every lane it would read shifted, cut short, stretched, filled in or as rests, and every changed or unknown value. Repeated ids get new ones on import.
  - The import report shows it by song, part and bar before anything is saved.
- [x] Save imported songs in IndexedDB (basic). Minimal Library: list, open, delete.
  - Database `groove-mate` v1 with every store of DATA_FORMAT §5; a project per imported record, with its `scoreHash`.
- [x] Expand repeated parts into the playback sequence (`src/core/score/sequence.ts`, checked against Groove Studio's playhead).
- [x] Generate ABC notation (identical to Groove Studio's).
  - Byte-identical on 1,511 queries × 4 option sets (editor, song sheet, PDF) and on the song sheets of 300 random songs. Also an "unrolled" sheet with every repeat written out.
  - abc2svg renders it (`abc2svg.ts`), and the note map (`noteMap.ts`) maps every drawn note to its bar and tick and every bar to its band on the sheet. Checked on the examples, 150 random songs and every grid; a 200-block song renders and maps in about 70 ms in Node.
- [x] Render four bars per row.
  - Laid out once at 800 px and scaled to the screen; every example lands each bar on the line `sheetLines` gives (abc2svg never wraps one).
- [x] Pagination fitted to the screen. Written view (with repeat signs) and an "unrolled" view.
  - Greedy whole lines per page; resizing keeps the top line in view and changes only page breaks. Arrow keys and PageUp/PageDown turn pages; the view choice is saved with the song.

**Done when:**
- Every example and test song renders.
- The ABC is byte-identical to Groove Studio's for the whole test corpus.
- Every drawn note is mapped to its bar and beat.
- No row is split across pages, and resizing changes only page breaks.
- The songs survive a browser refresh.

### Phase 2: Audio and synchronization (L)

- [x] Import local audio (MP3, WAV, M4A, as the browser supports), stored with the song (its original bytes, never re-encoded).
  - Done (PR B): on the Setup page (`#/song/<id>/setup`), one recording per song for now. Decoded once to check it plays and for its length; its sha256, waveform peaks (in a worker) and a first sync map (fixed tempo = the song's, bar 1 at 0 s) are saved with it in one transaction. Removing it, or deleting its song, removes everything stored for it. Stored as bytes, not a Blob: WebKit refuses Blobs in IndexedDB in private windows.
- [x] Audio playback through the single clock. Score-only playback with drum samples and click.
  - Score-only playback done (PR A): `core/score/events.ts` ports Groove Studio's MIDI writer (golden test on 600 grooves and 40 songs: same notes, velocities and order, exact times); its samples play from a look-ahead scheduler through a pure playback plan and a constant-tempo `TimeMap`. Play/Stop (Space), start from a clicked bar, the bar being heard is highlighted and its page turns into view; click and drums mutes are saved with the song. Checked in Chromium, Firefox and WebKit, including the real output rendered in an `OfflineAudioContext`: hits start within one sample of their time, velocity sets the level, a choke fades out in 200 ms.
  - Recording playback done (PR B): the recording plays through Signalsmith Stretch on the same clock, placed by its sync map (a bar before 0 s starts it late), with the click and optionally the drums; the score's Recording checkbox switches it on and off. Rendered offline in all three browsers: clicks in the recording land within 3 ms of their scheduled time through Signalsmith (at rate 1 and 0.8) and within one sample through the fallback.
- [x] Waveform display with a bar grid.
  - Done (PR B): a canvas waveform from the stored peaks pyramid, the score's bars drawn on it from the sync map, a playhead while playing; clicking it starts playback at that bar.
  - Zoom (after 3C): a whole song in one 96 px strip was too small to pick a bar in a 4-minute recording. The waveform now has a zoomed detail view (140 px) and, under it, an overview of the whole recording that marks the part shown. A recording opens on its first 16 bars. Zoom with −/+, Ctrl/⌘+scroll or a pinch; "Whole song" shows it all. Move the view by dragging, scrolling sideways, or clicking or dragging on the overview. While playing, the view follows the playhead a page at a time. A click picks a bar, a double-click plays from it, and Alt+click starts at that exact moment. The view's arithmetic is in `core/sync/waveView.ts` (unit-tested).
  - Time: the time under the pointer is shown (m:ss.sss and the bar), a time scale runs along the bottom, and a click shows the exact time clicked. **Make this bar 1** makes that spot the first downbeat (fixed mode; undoable): the way to skip a recording's intro, which is longer than the score.
  - Bar timing (fixed tempo): Synchronization shows a beat's and a bar's length and where bar N starts (`first downbeat + (N − 1) × bar`), with examples, worked out from the saved tempo and first downbeat.
  - Drum lane (fixed tempo): under the recording, the score's drums as a waveform (mixed once per score with the kit, `core/playback/drumTrack.ts`), placed by the sync. Drag it to line its hits up with the recording's: the first downbeat moves. Shift+drag a later bar: bar 1 stays and the drums stretch, giving the tempo. Each drag is one undoable sync edit, to the millisecond and 1/1000 BPM.
  - Pauses (fixed tempo): where the recording drifts from the score mid-song (a held chord, a break, a longer second chorus), Cmd/Ctrl+drag (or Alt/Option+drag) a bar on the drum lane: the drums split there, and a pause before that bar moves it and everything after it (dragged earlier, it takes time away). Or click near the bar and press *Add a pause before bar N* (0.5 s, to type over). A drag after a pause changes it; Shift+drag stretches the tempo, keeping bar 1 and the pauses. Pauses are drawn on the lane, listed under the bar timing (typed, or removed with ✕), saved with the sync (DATA_FORMAT §3.3) and heard in Practice: a loop doesn't play the pause after it, and its count-in keeps the tempo. Each edit is one undo step.
  - Preview with click starts a bar before the preview bar (or at the recording's start): started on the bar itself, music and click began together and always sounded in time, however wrong the sync.
  - Count-in before bar 1: a bar of clicks (bar 1's pattern, accent first) leads in to the score. The drum lane draws it, shaded and marked "count-in", to line up with a recording's own count-in (a drummer's four sticks); it sounds whenever playing starts before bar 1 (From the start, Preview of bar 1). Practice never starts before bar 1, so it never hears it.
- [x] Setup page:
  - Original BPM (decimals), first downbeat;
  - Tap Tempo, Set First Downbeat, ±10 ms fine-tuning;
  - preview bar → expected timestamp.
  - Done (PR C, `core/sync/edit.ts`): typed tempo and first downbeat (range-checked), Tap Tempo (`T`, a least-squares fit of up to 32 taps, starting over after a 2 s pause or a tap far off the beat), Set First Downbeat (`B` while listening: the heard recording time at the key's timestamp), ±10 ms nudges (`Alt+←`/`Alt+→`), Undo (`Ctrl/⌘+Z`), "Bar N starts at m:ss.mmm", Preview with Click from that bar, "From the start" (before bar 1), Save & Practice. Every edit is saved at once and heard at once: the controller retimes the drums and click on the recording without stopping it.
- [x] Master clock (recording position from the AudioContext).
  - The recording, drums, click and cursor are all placed through one plan on the AudioContext clock; a tap's recording time comes from the same plan (`heardMediaAt`).
- [x] Verify sync: Preview with Click, plus automated tests.
  - `tests/e2e/drift.spec.ts` renders the done-when test track through the real chain (controller, Web Audio output, Signalsmith) in an `OfflineAudioContext`, pumped every 25 ms by `suspend()`: in Chromium and WebKit, all 288 beats over 3 minutes within 1.9 ms of the recording (a constant ~1 ms from Signalsmith; start and end differ by 0.3 ms), and the same from bar 41. A sync 8 ms off fails it. Firefox has no offline `suspend()`; `tests/unit/sync.test.ts` checks the same schedule exactly (to 1e-9 s) without audio, from bar 1, 38 and the last.
- [x] Real-device checks left over from the Phase 0 spikes (`docs/real-device-checks.md`): checked by ear on macOS with a real song (Seven Nation Army): the recording, drums, click and loops play in sync. The measured latency check (tapping `B` on the click track) was skipped: telling a few ms apart by ear is impractical, and it only affects the cursor by a few ms.
  - Left open: whether the heard time subtracts `baseLatency` as well as `outputLatency` (ARCHITECTURE §4.4) stays as provisionally set after S3. If the cursor ever looks early or late on a device, the audio offset calibration (`audioOffsetMs`, DATA_FORMAT §3.5) corrects it.

**Done when:**
- A generated test track (clicks at 97.3 BPM, 1.234 s lead-in, 3 minutes) set to those values stays in sync. Test-measured drum and click sounds stay within **±5 ms** of the recording from start to end, so there is **no cumulative drift**.
- Starting from any bar puts the music at the right position.
- The song, audio and sync settings survive a refresh.

### Phase 3: Song Practice (M)

- [x] Highlight the current measure (default), beat or note. (PR 3C, with a cursor line; note falls back to measure when the note map isn't exact)
- [x] Automatic page turning: turns early by the anticipation setting, "Next page: bar N", repeats that jump back a page. (PR 3C: 1 beat, 2 beats or 1 bar early; the line being played stays on screen, in its own place since Phase 4, until its bar ends)
- [x] Speed control 50–100% (presets plus fine adjustment), pitch preserved. (PR 3A)
- [x] Count-in (1–2 bars, follows the recording's tempo) and metronome. (PR 3B; the count-in sounds even with the click off)
- [x] Independent volumes: Song, Drums, Click. (PR 3A; and Pause)
- [x] Loop selected bars, with an optional gap and count-in before each pass. (PR 3B: Shift+click or from/to, `L`; seams checked offline in Chromium and WebKit)
- [x] Keyboard shortcuts (§8). (PR 3C: `←`/`→` by bar, `↑`/`↓` and PageUp/PageDown by page, `Home` restarts; `F` and `Esc` come with Stage, Phase 4)

**Done when:**
- At 75% speed, the music, drum sound, click and highlight stay in sync (±5 ms in the engine, cursor ≤ 20 ms).
- A 4-bar loop repeats exactly, with no gap or click at the seam (offline render test).
- The page turns before the first note of the next page is due.

**Delivery: three PRs**, like Phase 2. Each one saves its settings with the song (`project.practice`, DATA_FORMAT §3.4) and adds its keys.

- **PR 3A: speed, volumes, pause.**
  - `controller.setRate(r)`: replans from the heard position, so the music, drums and click don't jump (ARCHITECTURE §4.3). Pitch is preserved (Signalsmith). Presets 50/60/75/90/100% and ±1% steps: `+` (also `=` and numpad `+`) and `-` (also numpad `-`). Without a recording, the score tempo is scaled.
  - Mixer: Song, Drums and Click gains on their buses (0–100%); the Drums and Click checkboxes become `D` and `M`.
  - Pause: `Space` pauses and resumes from the paused position; Stop goes back to the start bar. This adds `paused` to the state machine (ARCHITECTURE §7).
  - Tests:
    - the drift test from Phase 2 again at 75% (and 50%), with the recording through Signalsmith: every click within ±5 ms of the recording;
    - a test tone rendered offline at 75% keeps its frequency (within 1%);
    - a rate change mid-song keeps the position continuous (unit test on the plan).
- **PR 3B: count-in and loops.**
  - `countIn` and `gap` segments in the plan (ARCHITECTURE §4.3), pure and unit-tested.
  - Count-in: 0, 1 or 2 bars of clicks before Play, spaced by the local beat of the time map divided by the rate (§6.1); a countdown is shown.
  - Loops: pick a range of bars (click the first, Shift+click the last, or type "from/to"); `L` toggles it. A loop is a range of played measures, saved as `MeasureRef`s (with their pass). Options: a gap (0–4 s) and a count-in before each pass.
  - Which pass a click picks: in the Written view, a click on a bar inside a repeated part picks the pass now playing, or the first pass when stopped; in the Unrolled view, the exact pass. The "from/to" fields use played bar numbers.
  - Ordering (S2): Signalsmith keeps only one pending change, so the scheduler sends loop wraps and rate changes in order, each after the previous one has started. A wrap is one `schedule()` per pass.
  - Tests:
    - a 4-bar loop rendered offline in Chromium and WebKit: every pass's clicks within ±5 ms, and no gap or click at the seam (with and without a gap, at 100% and 75%); Firefox loop seams join the real-device checks;
    - a rate change (100% → 75%) about 100 ms before the seam: the wrap still lands within ±5 ms, and the next pass plays at 75%;
    - unit test: a click in each view picks the pass given above.
- **PR 3C: following the music.**
  - Highlight modes: measure (now), beat (the band narrowed to the beat), note (the boxes sounding now, from the note map; falls back to measure when the map isn't exact). A cursor line moves through the bar.
  - Page turns look ahead by `anticipationBeats` (default 1, up to 1 bar): the page turns when the next played bar inside that window is on another page, including repeats that jump back. (Changed from "up to 2 bars" in 3C: turning two bars early would hide the bar between.) "Next page: bar N" is shown in the page's bottom corner.
  - A page turn never hides the bar being played: when the page turns early, the old page's last line stays as the first line of the new page until its bar ends.
  - Keys of §8: `←`/`→` move by bar, `↑`/`↓` by page, `Home` restarts. This changes `←`/`→`, which turn pages today; pages move to `↑`/`↓` and PageUp/PageDown (said again in the PR's description).
  - Tests:
    - e2e telemetry that each page is shown before its first note is due, also at 75% and inside a loop; the cursor within 20 ms of the heard tick;
    - e2e: the bar being heard is always on screen, including across a page turn and a repeat that jumps back.

**Decided for 3A–3C:**
1. Count-in with clicks only. "Lead-in from recording" (`countIn.style: 'leadIn'`, §6.1) is left for later.
2. Speed: the UI offers 50–100%; the stored range stays 25–125% (DATA_FORMAT §3.4). (Since then: 50–150% offered, 25–150% stored; above 100% a recording is silent, see Phase 6.)
3. The 20 ms cursor target is checked by telemetry in Chromium only; other browsers are checked by eye on a real device.

### Phase 4: Stage Mode (S)

- [x] Full-screen score display with the minimal information set (§3). (Stage button or `F`: title, ♩ = BPM as heard, part and pass, bar, page, a beat light per beat and the count-in; an Exit button and nothing to edit)
- [x] Responsive score scaling: rows per page depend on the screen; readable from the kit at TV distance. (Each line spans the screen's width; the rows that fit its height make a page, all of one height)
- [x] Keyboard shortcuts work in Stage. `Esc` exits. (Leaving full screen leaves Stage; playback carries on)
- [x] Screen Wake Lock, re-acquired after a tab switch. (Without Wake Lock, Stage works and the screen may sleep)
- [x] Page transition optimization: no flicker, optional next-page preview, half-page turn as an option. (A line put on screen takes another's place, so nothing else moves; lines that stay are not redrawn. "Half page" in Follow: in the bottom half, the top half shows the next page, which is the preview. Checked per frame: the bar played never moves. A repeat or loop that jumps back to a line in the same row on another page turns only on the bar's last beat, so at most one beat of the bar played is off screen)

**Done when:** full-screen playback shows no editing tools; the screen doesn't sleep during a 5-minute song; there are no layout jumps on a page turn (checked by screenshots).

**As built:** the e2e test checks the wake lock with a stand-in (asked for on entering, again after a hidden tab, let go on leaving): that a real screen stays on for 5 minutes is a check by eye on a device. Layout jumps are checked on every frame, not only by screenshots.

### Phase 5: Library, backup and PWA (M) → **v1.0**

- [x] Library management: rename, duplicate, delete, favorites, folders, search, recently played. (PR 5A: Edit… on a card changes the title, artist and folder; Duplicate copies the song with its recordings and sync; ☆ marks a favorite; All / Favorites / Recently played, a folder list and a search box above the cards; the first Play of a visit puts the song in Recently played. The score record keeps its name, so Groove Studio gets the song back as it was.)
- [x] Export a song's sheet as a PDF (Export PDF on the song card; Groove Studio's print layout, done early on 2026-12-14).
- [x] Export a song as a `.groovemate` file (score + sync + settings, **with or without audio**). Import matches the student's own copy of the audio. (PR 5B: Export… on a song card; without audio, the import asks for each recording's copy and says if it is the same recording)
- [x] Export the score back to Groove Studio (a backup it can import). (PR 5B: one song as Song JSON, or every song in one Groove Studio backup)
- [x] Backup and restore the whole library. (PR 5B: Back up… in the library: one small file, the audio left out unless ticked; Restore asks once whether to keep both or replace songs already there, and takes all the MP3s at once, each matched to its song)
- [x] Offline, end to end: import, setup, practice and Stage all work with the network off. The drum samples and abc2svg are precached; songs and audio come from IndexedDB. (PR 5A: a Chromium test does all four with the network off from the first reload, and checks the sounds and abc2svg came from the cache)
- [x] Desktop PWA polish:
  - [x] file handling, so double-clicking a `.groovemate` or Song JSON file opens it in Groove Mate (Chromium; progressive enhancement); (PR 5B: the installed app, Chrome and Edge)
  - [x] window title per song; (PR 5A: “Song · Groove Mate”, “Song · Setup · Groove Mate”)
  - [x] a storage usage view (`navigator.storage.estimate()`). (PR 5B: in Back up…: songs, recordings and their audio size, and the space the browser allows)

**Done when:** all v1.0 acceptance tests in §9 pass.

### Phase 6: Advanced features (after v1.0)

- [ ] Multiple sync anchors: tap per bar, drag markers on the waveform, nudge, undo/redo, confidence flags. Needed for songs whose tempo drifts.
- [ ] Automatic beat and downbeat detection (onset detection; optionally steminize's MIT beat tracker).
- [x] Automatic speed training (start → target speed in steps every N loops). (PR 6B, #35: Trainer in Practice: from, up to, step, every N passes; each Play of a loop starts at the start speed, and a new speed starts only at a pass's start, recording, drums and click together; a resume after Pause carries on; − / + while training is where it goes on from; kept with the song)
- [x] Dual screen mode. (PR 6F, #40: "Second screen" in Practice opens a window with Stage's score, to drag to the TV and make full screen; the controls stay on the laptop. One engine and one clock: the window is drawn from the practice page, its styles copied in, so nothing is loaded again and it works offline. Keys work in either window; closing it brings the score back. The score moves on that window's own frames, so it keeps following while the laptop window is minimised or covered)
- [x] Faster than the record (#39): speed and the trainer go up to 150%. Above 100% the recording is silent and the drum guide plays (even when switched off), with the click as set: a sped-up record sounds poor, and playing over tempo is drill. It goes by pass: a trainer pass past 100% mutes the recording from its start, and one back at 100% or below brings it back (the recording runs on silently, so it is in place). Practice shows the Recording tick box struck through; practice history counts those passes as drums. A held `+` stops at 100%; going past it takes a fresh press, the Faster button or a preset.
- [x] Multiple audio tracks per song (e.g. original + drumless). (PR 6D, #37: Setup's "Add another track…"; a track as long as the one shown (±1 s) starts with its sync; each track keeps its own sync; a Track menu in Setup and next to Recording in Practice; switched while playing, the new track carries on from the bar heard, with no count-in; the track chosen is kept with the song)
- [x] Multiple arrangements per song sharing one audio track. (PR 6E, #38, "levels": Lvl 1 / 2 / 3 buttons on a song card, in front of Open; "+ Lvl N" adds a level from a Song JSON file. Each level is its own score, Setup, loops, trainer and history; it starts from the level it was added from (the same recordings, audio stored once, and their sync). The title, artist, folder and favorite are the song's. Song files and backups keep the levels together)
- [x] Practice history. (PR 6C, #36: each visit to a song's practice view in which it plays 10 s or more is a session: when, time playing, the speeds heard, recording or drums. The card says "Practised today · 5 times, 1 h 10 min"; clicking it lists the sessions with the last 7 days and all-time totals. Kept on this device only: not in song files or backups yet)
- [ ] (Decide later) Basic score corrections inside Groove Mate.

**Rough MVP effort (Phases 0–5):** the repository plan's estimate was 10–15 effective development days, made "without checking the source". The research shows reuse means **porting with proof**, not copying. Expect roughly **15–25 working sessions**. This will be re-estimated after Phase 0.

---

## 8. Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` | Play / Pause |
| `←` / `→` | Previous / Next bar |
| `↑` / `↓` | Previous / Next page |
| `Home` | Restart song |
| `+` / `−` | Increase / Decrease speed |
| `L` | Toggle loop |
| `M` | Toggle metronome |
| `D` | Toggle drum sound |
| `F` | Full screen (Stage) |
| `Esc` | Exit Stage Mode |
| `T` | Tap tempo (Setup) |
| `Alt+←` / `Alt+→` | Nudge first downbeat −/+ 10 ms (Setup) |
| `B` | Set first downbeat: tap on bar 1 while listening (Setup) |
| `Ctrl/⌘+Z` | Undo the last sync change (Setup) |

---

## 9. v1.0 acceptance tests

| Test | Expected result | How it is checked |
|---|---|---|
| Import the teacher's Song JSON | Complete, correct score | e2e on `examples/`; ABC identical to Groove Studio's |
| Import a song with repeats | Correct played order | unit test on the sequence (e.g. written `[0,1,2,3]` → played `[0,1,0,1,2,3]`) |
| Import an MP3 | Plays | e2e with a generated test file |
| Set BPM and offset | Music and score in sync | generated click track, end-to-end ≤ 20 ms, no drift over 3 min |
| Start from any bar | Music jumps to the right place | e2e: seek to bar N → audio position = expected ± 5 ms |
| Play at 75% speed | Music, drums, highlight stay in sync | offline render + cursor telemetry |
| Loop 4 bars | Repeats the exact range, seamless | offline render test |
| Reach the end of a page | Next page shown before its first note | e2e telemetry |
| Full-screen playback | No editing tools visible | screenshot test |
| Refresh the browser | Songs, audio and settings kept | e2e |
| Go offline | Cached app and local songs still work | e2e with network blocked |
| Install as an app (Chrome/Edge desktop) | Opens in its own window at the Library, works offline | PWA e2e (service worker enabled) + manual check |
| New version deployed | "Update available" prompt; never reloads during playback | PWA e2e with two builds |
| Export to and re-import into Groove Studio | Groove Studio accepts the file unchanged | reference harness test |

---

## 10. Testing strategy

| Layer | Tool | What |
|---|---|---|
| Engines (`core/`) | Vitest | sequence, sync math, clock plan, loops, count-in, validation, storage (fake-indexeddb). ≥ 90% line coverage outside `audio/`. |
| Compatibility | Vitest + pinned Groove Studio JS | identical parsing, validation, ABC and backups across the corpus |
| Audio timing | Playwright + `OfflineAudioContext` | rendered sound vs planned times; loop seams; speed changes |
| UI flows | Playwright (Chromium; smoke and library flows in Firefox and WebKit) | import → setup → practice → stage; refresh; offline |
| Manual | checklist in `docs/testing.md` | real speakers, Bluetooth latency, TV via HDMI, Wake Lock, 10-minute songs |

**Rules carried over from Groove Studio:**
- **Hermetic e2e:** service workers are blocked, and the shared fixture (`tests/e2e/fixtures.ts`) aborts every request to another origin. Each test gets a fresh IndexedDB (from Phase 1, when storage exists).
- **Production build under the Pages path:** every e2e test runs against `dist/`, served by `tests/e2e/static-server.ts` under `/groove_mate/`.
- **PWA tests:** a dedicated spec turns service workers back on and serves its own copy of `dist/`, so it can simulate a deploy on disk (`tests/e2e/deploy.ts`). It covers offline, update, and offline after an unaccepted update. Installing is checked by hand.
- **Precache list:** generated from the build, so it can't go stale (Groove Studio's main PWA pitfall).
- **Test audio:** only generated (no copyrighted songs in the repo).
- **Snapshots:** screenshot baselines only for Linux CI.
- **Verify loop:** `npm run check` before every commit.

---

## 11. Non-goals for v1

- A full groove or song editor (use Groove Studio).
- AI drum transcription, PDF music recognition, AI-generated teaching scores (ChatGPT transcription happens outside the app).
- Cloud storage and accounts; streaming service integration.
- Stem or drum separation.
- Phone-specific layout; Electron packaging.

---

## 12. Future extensions

Ideas from the repository plan, after v1:
- automatic beat detection (Phase 6, open);
- MIDI drum input to score timing accuracy.
- typing loop ends and the preview bar as the sheet's bar and pass ("bar 3, 2nd time"): these fields still count bars as played, repeats included, and show the sheet's numbers beside them (#42).

Done in Phase 6: dual screen (#40), drumless track switching (#37), practice history (#36), multiple arrangements per song ("levels", #38).

**Shared brand, different look:** Groove Studio (mobile-first: Create · Edit · Learn) and Groove Mate (desktop-first: Sync · Practice · Perform) share one brand style with different icons and layouts.

---

## 13. Decisions

All decided on 2026-12-13:

1. **Stack:** Svelte 5 + TypeScript + Vite, delivered as a desktop-first PWA.
2. **Song JSON = Groove Studio's song format** (a Groove Studio backup file), not the step-index schema from the repository plan.
3. **Audio:** Web Audio + Signalsmith with an exact clock. Spike S2 confirms it; the fallback is `HTMLAudioElement` + `preservesPitch` with clock smoothing.
4. **License:** GPL-2.0-only (THIRD_PARTY.md §1).
5. **Shared recordings:** a `.groovemate` export leaves the audio out by default ("Include audio" is opt-in). The student adds their own copy, matched automatically.
6. **Devices:** desktop browsers only for v1 (Chrome, Edge, Firefox, Safari). iPad can come later.
