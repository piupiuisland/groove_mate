# Groove Mate: third-party code, licenses and reuse decisions

Status: **proposal for review**. Licenses were checked on 2026-12-13 against the cloned repos' LICENSE files and the npm registry (`npm view <pkg> license`). This is engineering due diligence, not legal advice.

## 1. Groove Mate's own license

The repository `LICENSE` is the **GNU GPL version 2** text.

**Decided (2026-12-13): the project is `GPL-2.0-only`** (`package.json` `"license": "GPL-2.0-only"`, SPDX headers on every source file). Why:
- **abc2svg 1.3.2,** which we vendor, says "GNU General Public License version 2 as published by the FSF", with no "or later".
- **Groove Scribe** (© 2015 Lou Montulli, Mike Johnston), whose code we port, says "released under the GPL V2 license". Groove Studio's `package.json` says `GPL-2.0-or-later`, but the upstream text names only v2.
- **The combined work can only be distributed under GPL-2.** Calling it "or later" would overstate what we can offer.

**Consequences:**
- **Licenses we can't combine with:** Apache-2.0 (incompatible with GPL-2), LGPL-3.0 and GPL-3.0. Each one stays out of anything shipped in the built app.
- **Dev-only tools under those licenses are fine,** because they are not distributed in the build.
- **License check:** the last step of every `npm run build` (`scripts/check-licenses.ts`). A Vite plugin records which npm packages actually end up in the bundle, and the build fails if any of their licenses is outside the allow-list in §5. It checks *bundled* code, not every production dependency: Svelte's compiler depends on `aria-query` and `axobject-query` (Apache-2.0), but they run only at build time and never ship. Vendored and ported code (abc2svg, Groove Studio modules, samples) is not on npm and is tracked by hand in §2.

Every source file starts with `SPDX-License-Identifier: GPL-2.0-only`.

## 2. Code we reuse (copied or ported)

| Component | Source | License | How we use it | Obligations |
|---|---|---|---|---|
| **abc2svg 1.3.2** (`abc2svg-1.js`) | Groove Studio `js/abc2svg-1.js` (© 2014-2015 Jean-François Moine) | GPL-2.0-only | Vendored **verbatim** in `src/vendor/`; imported as text and run as one function body that returns `Abc` (like a classic script, in its own lazy chunk); typed wrapper in `core/notation/abc2svg.ts` | Keep the header; ship source (the repo is public); list in About |
| **Groove Scribe / Groove Studio pure modules** (`constants`, `musicMath`, `noteArrays`, `grooveData`, `urlSerialization`, `abcNotation`, `studio/grooveModel`, `studio/song`, `studio/library`, parts of `midiFile`, `studio/practice`, `studio/pdf`, `studio/exportPdf`) | `../GrooveScribe-mobile` @ `7931695`; `abcNotation` and the song sheet (`studio/song` `songAbc`) @ `2791d00` (quarter-note triplets, the triplet-grid feet voice, kick-only quarter-note triplets, the kick + hi-hat foot chord length, bolder bar lines; part names clear of stickings and after `|:`, the continuous PDF layout); `studio/pdf` and `studio/exportPdf` @ `2791d00` (the PDF export) | GPL v2 (© 2015 Lou Montulli, Mike Johnston; fork changes by the Groove Studio authors) | **Ported to TypeScript** with behaviour kept identical (golden tests). Each file has a header naming its origin file and commit | Keep the copyright notices; mark the files as modified (GPL-2 §2a: "carry prominent notices stating that you changed the files", with a date) |
| **Drum samples** (`soundfont/NewDrumSamples/OGG`, `MP3`) | Groove Studio | Groove Scribe samples: shipped under GPL v2 with Groove Scribe. **Exact provenance is undocumented** | Copied unchanged to `public/samples/{ogg,mp3}/` (the 25 notes Groove Studio's soundfont plays, plus `Drag`) | Keep `CREDITS.md`; **ask Groove Scribe upstream about their provenance** before a public release (open item) |
| **Crash L / Crash R samples** | Naked Drums by Wilkinson Audio, SFZ port by kinwie (via Groove Studio) | **CC-BY 4.0** | Same as above | **Visible attribution** in About and in `public/samples/CREDITS.md`: title, author, license link, "modified (trimmed, levelled, mono)" |
| Reference harness (`tests/reference/groovestudio/`) | Groove Studio | GPL v2 | Original JS, pinned (10 files from commit `2791d00`), used **only in tests** to compare outputs | Source, commit and license notice in `tests/reference/groovestudio/README.md`; not shipped |
| **App logo** (`scripts/icons/logo.png` → `public/icons/*.png`) | Own work of the Groove Mate project | GPL-2.0-only, like the rest of the repo | Source of every app icon, rendered by `scripts/icons/render.py` | None beyond the repository license |

**Small algorithms we may copy later,** each only with a file-level attribution comment plus an entry here:

| Candidate | Source | License | Phase | Why copy instead of writing |
|---|---|---|---|---|
| Beat and downbeat tracker `src/analysis/beats.ts` | steminize | MIT (© 2026 Neil) | 6, optional | Dependency-free and tested; writing our own is weeks of DSP work |
| Onset detection + `alignBarsToOnsets` (`packages/audio-engine/src/onsets.ts`) | OpenVoicing | MIT (© 2026 PJ Doland) | 6 | Small and proven for auto sync; MIT requires keeping the notice |

MIT code is GPL-2 compatible. Copying it requires keeping the copyright and permission notice in the file and in §4.

## 3. Runtime dependencies (in the built app)

| Package | Version checked | License | Why it's needed | Simpler alternative? |
|---|---|---|---|---|
| `svelte` | 5.60.2 | MIT | The chosen UI framework; compiles to a small runtime | Vanilla DOM (like Groove Studio). Possible, but the sync editor and practice UI have enough reactive state that hand-written DOM gets expensive. Svelte's runtime cost is small. |
| `signalsmith-stretch` | 1.3.2 | MIT | Pitch-preserving slow-down in an AudioWorklet, scheduled on context time (single clock, sample-accurate loops). Used by OpenVoicing | `<audio>.preservesPitch` (no dependency, but imprecise position and loops); `AudioBufferSourceNode` (exact, but pitch changes with rate); `soundtouchjs` (LGPL-2.1, GPL-compatible, lower quality, we'd write the worklet glue). **Kept as fallback:** `AudioBufferSourceNode` at rate 1. |
| `fflate` | 0.8.4 | MIT | ZIP read/write for `.groovemate` bundles (~8 KB gz, no deps) | Write a store-only ZIP ourselves (~200 lines: CRC32, headers). Feasible, but reading third-party ZIPs, e.g. ones re-zipped by macOS Finder with deflate, needs inflate. fflate is the smallest correct option. |

**That is the whole runtime list.** Anything else needs a row here and a review.

**Not needed, done ourselves:**
- **IndexedDB wrapper** (`idb`): ~80 lines of our own.
- **Schema validation** (`zod`/`valibot`): hand-written validators. The formats are small and fixed, as in OpenVoicing.
- **Router:** hash routing, ~30 lines.
- **State library:** see ARCHITECTURE D8.
- **WaveSurfer:** see §6.
- **PWA tooling** (`vite-plugin-pwa` / Workbox, MIT): not used. A hand-written service worker plus a post-build script that writes the precache list (ARCHITECTURE D9, §12). Fallback if the worker grows.

## 4. Development dependencies (not shipped)

| Package | Version | License | Purpose |
|---|---|---|---|
| `vite` | 8.4.2 | MIT | dev server, build |
| `@sveltejs/vite-plugin-svelte` | 7.3.3 | MIT | Svelte compilation |
| `typescript` | 6.0.3 (pinned `~6.0`) | Apache-2.0 | type checking only; emits no runtime helpers (`importHelpers: false`, target ES2022). Not 7.x yet: `typescript-eslint` supports TypeScript < 6.1 |
| `typescript-eslint` | 8.75.0 | MIT | TypeScript lint rules and parser |
| `eslint-plugin-svelte` | 3.24.1 | MIT | Svelte lint rules |
| `@eslint/js`, `globals` | 10.0.1, 17.15.0 | MIT | ESLint base rules and environment globals |
| `prettier-plugin-svelte` | 4.2.0 | MIT | formatting `.svelte` files |
| `@types/node` | 24.19.5 | MIT | types for build scripts and tests |
| `svelte-check` | 4.8.0 | MIT | type checking `.svelte` |
| `vitest` | 5.1.2 | MIT | unit tests |
| `@playwright/test` | 1.66.0 | Apache-2.0 | e2e, offline audio tests |
| `fake-indexeddb` | 6.2.9 | Apache-2.0 | storage unit tests (added in Phase 1) |
| `ajv` | 8.20.0 | MIT | tests only: check `examples/*.json` and the guide's example against `schemas/song-v1.schema.json`, and later keep the schema in step with the hand-written validator (the app itself does not ship a schema library) |
| `eslint` | 10.17.0 | MIT | lint, including folder boundary rules |
| `prettier` | 3.10.2 | MIT | formatting |

Apache-2.0 tools are fine because they are not distributed in the built app. The CI license check (§1) runs on **production** dependencies only.

## 5. License allow-list for shipped code

`MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `Zlib`, `GPL-2.0-only`, `GPL-2.0-or-later`, `LGPL-2.1-or-later`, `MPL-2.0` (no Exhibit B), `CC-BY-4.0` (assets only).
Anything else fails CI until it is reviewed.

## 6. References studied but not used

| Project | License | Decision | Reason |
|---|---|---|---|
| **alphaTab / alphaSynth** | MPL-2.0 (file-level copyleft, GPL-compatible via secondary-license clause, no Exhibit B) | **Ideas only, re-implemented clean-room.** No alphaTab file or substantial excerpt is copied. | We render with abc2svg and play a real recording; alphaSynth and the renderer would duplicate engines. Ideas taken: the `(bar, occurrence, position, time)` sync model, the played-bar backbone, binary-search time maps, cursor interpolation and jump rules, scroll strategies, the count-in planning rule, the sync-editor algorithms (RESEARCH §2). If a file is ever copied, it keeps MPL-2.0 and its notice in a separate `vendor/alphatab/` folder. |
| **OpenVoicing** | MIT | Patterns only, plus possibly `onsets.ts` (§2) | React + alphaTab stack. Patterns taken: framework-free core, Signalsmith scheduling, Safari gesture rules, sync editing UX, bundle conventions. Name not used ("OpenVoicing" is not covered by its MIT license). |
| **WaveSurfer.js** v8.1.2 | BSD-3-Clause | **Not used.** Own canvas waveform (~650 lines). | It wants to own media playback; the timeline is seconds-only (no bar grid from anchors); no snapping; loops are app-level and late by a frame. Fallback if needed: pin a version and use a media adapter (RESEARCH §3.4); BSD-3 requires the notice in About. |
| **abcjs** 6.7.3 | MIT | **Not used.** | It would be a second renderer; no `%%map` support; wall-clock timing. Ideas taken: event-list shape, `endX` interpolation, `lineEndAnticipation`. |
| **OpenSheetMusicDisplay** 3.0.0 | BSD-3-Clause | **Not used.** | MusicXML-centric. Ideas taken: written vs enrolled timestamps, page index from time, overlay cursor, fixed measures per system. |
| **steminize** | MIT | Ideas, plus possibly `beats.ts` (§2) | Ideas taken: `Transport` loop passes, `smoothPos`, writing metadata last, `tabSync` anchors, OPFS. |
| **Modern abc2svg** 1.22.x | **LGPL-3.0** | **Not usable** | Incompatible with GPL-2.0-only; also deprecated on npm. Stay on 1.3.2. |
| `soundtouchjs` 0.3.0 | LGPL-2.1 | Alternative only | Compatible (LGPL-2.1 allows conversion to GPL-2), but Signalsmith is better on full mixes and ships a worklet. |
| `@soundtouchjs/audio-worklet` 2.1.1 | npm says MPL-2.0 | Not used | Relicensing a SoundTouch (LGPL) port as MPL needs verifying first. |
| `rubberband-wasm` 3.3.0 | GPLv2 | Alternative only | Best quality, but heavier. Keep in mind if Signalsmith quality on drums is poor. |
| MIDI.js, jsmidgen, base64 soundfonts | (Groove Scribe bundle) | **Left behind** | Replaced by a Web Audio sampler on the single clock. MIDI export is out of scope. |

## 7. Attribution checklist for releases

- [ ] `LICENSE` (GPL-2) at the repo root, and SPDX headers in source files.
- [ ] `src/vendor/abc2svg-1.js` header intact.
- [ ] Ported files carry "Ported from GrooveScribe-mobile `<path>` @ `<commit>`; © 2015 Lou Montulli, Mike Johnston; modified <date>".
- [ ] `public/samples/CREDITS.md` shipped. The About screen shows the CC-BY 4.0 credit for Crash L/R and the Groove Scribe credit.
- [ ] The About screen lists every runtime dependency (§3) and copied algorithm (§2) with its license. `THIRD_PARTY_NOTICES.txt` is generated at build time from the production dependency tree, plus a hand-kept list for vendored and ported code.
- [ ] Source availability: the GitHub repo is public and linked from About (GPL-2 §3 for a web-distributed app).
