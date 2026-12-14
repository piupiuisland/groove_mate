# Groove Studio reference copy (tests only)

These files are **verbatim copies** of Groove Studio's import code and ABC
writer, used only by the tests: to prove that Groove Mate's Song JSON files are
accepted unchanged by Groove Studio itself, and that Groove Mate's ports
(`src/core/groove`, `src/core/notation/abc.ts`, `src/core/score/events.ts`) behave exactly like the
originals. They are never bundled into the app.

- **Source:** https://github.com/piupiuisland/GrooveScribe-mobile
- **Commit:** `2791d00dc89b1b1124a8dd374659af0877826ccd` (2026-12-14)
- **Files** (same paths as in the source repository):
  `js/constants.js`, `js/musicMath.js`, `js/grooveData.js`, `js/noteArrays.js`,
  `js/urlSerialization.js`, `js/studio/grooveModel.js`, `js/studio/song.js`,
  `js/studio/library.js`, `js/abcNotation.js`, `js/midiFile.js`
- **License:** GNU General Public License v2, as stated in the source
  repository's `LICENSE.txt`: "Groove Scribe Project, Copyright 2015 Lou
  Montulli, Mike Johnston. Groove Scribe has been released under the GPL V2
  license." Groove Mate is GPL-2.0-only too; the full text is in `LICENSE`.

Do not edit these files. To move to a newer Groove Studio, copy the same files
from the new commit (`git show <commit>:<path>`), update the commit above, and
run `npm test`: a failing test means the two apps no longer agree on the format.

They run in Node. The only browser global they touch is `window.location`
(when serialising a query), which `../groovestudio.ts` stubs before loading them.
`midiFile.js` writes through the `Midi` global (jsmidgen); the tests stand in a
recorder for it that keeps every note with its unrounded delay.
