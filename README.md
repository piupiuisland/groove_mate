# Groove Mate

> Your music. Your score. Your tempo.

Groove Mate is a desktop-first drum practice app. It plays drum scores from
[Groove Studio](https://github.com/piupiuisland/GrooveScribe-mobile) in sync with the real recording, and follows the music on
the sheet: the bar is highlighted and the pages turn by themselves.

**Stack:** Svelte + TypeScript + Vite, delivered as a desktop-first PWA. Local-first: no account, no server; your
songs and audio stay in your browser.

**Status:** v1.0 is built (Phases 0–5), and so is most of Phase 6 (PRs up to #40, 2026-12-17). Still to come: several
sync anchors for songs whose tempo drifts, and automatic beat detection ([PLAN.md](PLAN.md) §7).

## What it does

**Library**
- Import songs from a Groove Studio Song JSON file (picked or dropped on the page), or from a pasted Groove Scribe link.
- Song cards with the meter, tempo and bars. Search; All / Favorites / Recently played; folders.
- Rename, duplicate, delete.
- **Levels:** up to three drum sheets for one song (Lvl 1 / 2 / 3), each with its own setup and practice. They share the audio, which is stored once.
- **Practice history** on each card ("Practised today · 5 times, 1 h 10 min"), with a list of sessions.

**Score**
- The sheet drawn with abc2svg, in Groove Studio's notation: written (with repeats) or unrolled (as played).
- Export the sheet as a PDF.

**Setup: the score in sync with a recording**
- Add an MP3 or WAV. Its waveform has a time scale and zooms.
- Set the tempo (decimals allowed) and bar 1: type them, tap the tempo (T), or tap bar 1 while listening (B).
- Drag a drum lane under the waveform to move bar 1. Shift+drag a later bar to fit the tempo.
- Pauses where the recording has more time than the score: Alt+drag a bar, or add one before a bar.
- Cmd/Ctrl+drag splits the lane, so only the part after the split moves.
- Undo for the sync.
- **Several audio tracks per song** (say the original and a drumless mix). A track of the same length starts with the other one's sync.

**Practice**
- Plays the recording, a drum guide (sampled kit) and a click, all on one Web Audio clock. A song without audio practises with the drums and click alone.
- Speed 50–150% with the pitch kept. **Above 100%, the recording is silent and the drums and click play.**
- Loops (Shift+click a bar), with an optional gap between passes. Count-in before Play and before each pass.
- **Speed trainer:** a loop starts slow and goes up a step every few passes.
- Highlight by bar, beat or note. The page turns early, by a whole or a half page. Rows per page are set to fit the screen, or chosen.
- Mixer for the song, drums and click. Keys for Play, bars, pages, speed and the mix (PLAN.md §8).
- Switch tracks while playing: the new one carries on from the same bar.

**Stage and the second screen**
- **Stage:** the score full screen, with the title, tempo, part, bar, page and beat lights. The screen is kept awake.
- **Second screen:** the score in its own window, to drag to a TV and make full screen, while the controls stay on the laptop.

**Files, backup and offline**
- Export a song as a `.groovemate` file, with or without its audio. When the audio is left out, importing asks for your own copy and checks it is the same recording.
- Export Song JSON, or a Groove Studio backup, back to Groove Studio.
- Back up and restore the whole library. A storage view shows how much space is used.
- Installable PWA: it works offline, opens `.groovemate` and Song JSON files (Chrome and Edge), and offers updates without reloading mid-song.

## Development

Needs Node 24 (`.nvmrc`).

```sh
npm install
npm run dev          # dev server (no service worker)
npm run check        # lint + typecheck + format check + unit tests (run before every commit)
npm run build        # production build + service worker → dist/
npm run preview      # serve dist/ at http://127.0.0.1:4173/groove_mate/ (like GitHub Pages)
npx playwright install chromium firefox webkit   # once
npm run test:e2e     # e2e: smoke in 3 browsers, PWA install/offline/update in Chromium
npm run icons        # re-render public/icons from scripts/icons/logo.png (needs Python 3 + Pillow)
```

| Document | Contents |
|---|---|
| [PLAN.md](PLAN.md) | goals, pages, roadmap, acceptance tests, open decisions |
| [ARCHITECTURE.md](ARCHITECTURE.md) | engines, the single playback clock, state machine, PWA |
| [DATA_FORMAT.md](DATA_FORMAT.md) | Song JSON (Groove Studio compatible), sync, practice settings, `.groovemate` bundles |
| [docs/song-json-guide.md](docs/song-json-guide.md) | how to write a Song JSON file (prompt-ready for ChatGPT); schema in `schemas/`, examples in `examples/` |
| [RESEARCH.md](RESEARCH.md) | findings from OpenVoicing, alphaTab, WaveSurfer.js, Groove Studio and others |
| [THIRD_PARTY.md](THIRD_PARTY.md) | licenses, reused code, dependency decisions |
| [docs/repository_plan.md](docs/repository_plan.md) | the original repository plan (written as "Groove Player") |

License: GPL v2 (see [LICENSE](LICENSE) and THIRD_PARTY.md).
