# Handoff from GrooveScribe-mobile ("Groove Studio")

Notes carried over from the sister project at
`../GrooveScribe-mobile` (GitHub: `piupiuisland/GrooveScribe-mobile`), so a new
Claude session in this repo starts with what was learned there. Read this, then
decide together with the user what groove_mate should reuse.

## What Groove Studio is

An offline, installable iPhone PWA for a young drum learner (Ronnie), deployed to GitHub
Pages with no backend and no build step (native ES modules). It wraps the Groove Scribe
engine (forked from `montulli/GrooveScribe`) in a dark, mobile-first UI:

- **Editor** (`studio.html`): tap grid, tempo, grid size (1/4, 1/8, 1/16, 1/32), meter, measures, Full kit.
- **My Grooves**: IndexedDB library, folders, autosave, JSON backup/restore.
- **Practice**: beat pads, count-in, automatic tempo progression.
- **Songs** (`song.html`): parts × 1–4 made of 2-bar blocks, full kit (crash L/R, ride, 4 toms), sheet + PDF.

Its `CLAUDE.md` is the best single description of the code; read it before reusing anything.

## The playback engine (most likely what a drum player reuses)

```
Groove Scribe URL query ──► GrooveData ──► ABC ──► SVG   (abc2svg)
                                 └───────► MIDI file ──► MIDI.js soundfont playback
```

- **Data contract:** `GrooveData` (`js/grooveData.js`), parsed from / serialized to the
  Groove Scribe URL query (`js/urlSerialization.js`). Notes are arrays scaled to 32 steps per
  measure whatever the grid. A link plays the same in the classic editor and in Groove Studio.
- **MIDI:** `js/midiFile.js` builds a MIDI file with the vendored `jsmidgen.js`. Drum notes are
  General MIDI percussion (crash L/R = 57/55, mid toms 47/45, …).
- **Playback:** the vendored `MIDI.js` plays the file through soundfonts in
  `soundfont/` (`gunshot-ogg.js` / `-mp3.js` hold the drum kit as base64; the raw samples are in
  `soundfont/NewDrumSamples/`). `js/unmute.js` makes iOS play audio with the silent switch on.
- **Adapter:** `js/studio/engine.js` (`StudioEngine`, ~160 lines) drives `GrooveUtils` without
  the classic editor's DOM: overrides `getTempo` / `getSwing`, hooks `midiEventCallbacks`,
  emits `ready / play / stop / loop` events, count-in as a separate MIDI loaded first,
  `position()` from the MIDI clock.
- **Timing caveat:** beat highlighting follows the MIDI clock and is approximate. Precise
  audio↔visual sync on a Web Audio clock was deliberately deferred. A dedicated drum player
  may want its own Web Audio scheduler instead of MIDI.js; decide this early.
- **Compound meters** (6/8, 9/8, 12/8) count dotted quarters: BPM shown as ♩., click on main
  beats. The URL `Tempo` stays in quarter notes (♩. = 60 is `Tempo=90`).

## License and credits

- Both repos are **GPL v2**. Groove Scribe is © 2015 Lou Montulli, Mike Johnston; copying its
  code here is fine under GPL v2, with the copyright notice kept.
- Crash L/R samples are from Naked Drums by Wilkinson Audio, **CC-BY 4.0**: credit required (see
  `soundfont/NewDrumSamples/CREDITS.md` in the sister repo). Mid toms are re-pitched from the
  kit's own rack/floor tom. Everything else ships with Groove Scribe.

## Gotchas learned the hard way

- **Serve over HTTP** (`npm run serve`); `file://` breaks soundfont loading (CORS).
- **PWA offline:** every file loaded at startup must be in the service worker's precache list,
  and the cache version bumped, or the installed app breaks offline. Keep every URL relative
  (GitHub Pages serves under `/<repo>/`).
- **iOS kills a backgrounded PWA mid-write:** stash edits synchronously in `localStorage` before
  the (debounced) IndexedDB write, and recover them on next launch.
- **Safari refuses `navigator.share`** after async work: show a "ready, tap to share" sheet.
- **abc2svg** renders a plain space collapsed: use ` ` for spacing in annotations.
- Playwright: block service workers suite-wide so tests are hermetic; opt in only in a PWA test.

## How the user works (carry these over)

- Commit only when asked. Usual flow: work on a branch off `main`, commit locally, then ask
  "push and open a PR?". The user merges PRs themselves in the GitHub UI, then says
  "merged, delete the branch". Check with `gh pr view N --json state` that it is MERGED before
  deleting; GitHub sometimes deletes the remote branch itself (check `git ls-remote`).
- Stacked PRs did not auto-retarget to `main` after the base merged: prefer basing on `main`.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  PR body ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Never commit the user's untracked draft files; add files explicitly.
- Never commit local macOS (`*-darwin.*`) Playwright snapshots.
- The `gh` account on the work machine (`ruhuizhao`) has write but **not admin** on
  `piupiuisland/*`: admin settings (default branch, enabling Pages) are done by the user's
  `piupiuisland` account on another machine. Give them the exact setting or `gh api` command.
- The user writes in English or Chinese; answer in the language they used.
- Keep personal details (email, names) out of requests to outside services.

## Open questions for groove_mate

- What exactly the "drum player" plays: Groove Scribe links, Groove Studio songs/backups, MIDI
  files, or audio play-along?
- Reuse the GrooveScribe engine (MIDI.js) or build a Web Audio sampler from the same samples?
- Same stack (no-build ES modules, PWA on GitHub Pages) or something else?
