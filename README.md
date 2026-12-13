# Groove Mate

> Your music. Your score. Your tempo.

Groove Mate is a desktop-first drum practice app. It plays drum scores from
[Groove Studio](https://github.com/piupiuisland/GrooveScribe-mobile) in sync with the real recording:
- the current bar is highlighted;
- pages turn automatically;
- you can slow the song down, loop bars, and add a count-in;
- Stage Mode shows the score full screen on a laptop or TV.

**Stack:** Svelte + TypeScript + Vite, delivered as a desktop-first PWA. Local-first: no account, no server; your
songs and audio stay in your browser.

**Status:** Phase 0: the app shell, PWA and tooling are in place; song import comes in Phase 1 ([PLAN.md](PLAN.md)).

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
