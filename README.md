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

**Status:** planning. No application code yet.

| Document | Contents |
|---|---|
| [PLAN.md](PLAN.md) | goals, pages, roadmap, acceptance tests, open decisions |
| [ARCHITECTURE.md](ARCHITECTURE.md) | engines, the single playback clock, state machine, PWA |
| [DATA_FORMAT.md](DATA_FORMAT.md) | Song JSON (Groove Studio compatible), sync, practice settings, `.groovemate` bundles |
| [RESEARCH.md](RESEARCH.md) | findings from OpenVoicing, alphaTab, WaveSurfer.js, Groove Studio and others |
| [THIRD_PARTY.md](THIRD_PARTY.md) | licenses, reused code, dependency decisions |
| [docs/repository_plan.md](docs/repository_plan.md) | the original repository plan (written as "Groove Player") |

License: GPL v2 (see [LICENSE](LICENSE) and THIRD_PARTY.md).
