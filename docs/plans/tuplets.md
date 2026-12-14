# Plan: triplets and mixed rhythms

Status: plan for a coding session (2026-12-13). PR 1 is done (#13). PR 2 is done in Groove Studio (GrooveScribe-mobile #15, #16, and #17 for the kick-stems-down feet voice found on the way, merged as `e6e00b1`) and ported in #14; half-note triplets were left out. D2 is decided: Groove Studio's writer is changed first, and Groove Mate's port follows. D3 is approved (2026-12-14); PR 3's design is in `docs/plans/tuplets-pr3.md`.

## 1. The problem

A transcribed song wrote a quarter-note triplet (the last two beats of a 4/4 bar split into three) on the 1/32 grid (`division: 32`):

| Note | Exact position (beats) | On the 1/32 grid |
|---|---|---|
| 3 | 2.0 | 2.0 |
| 4 | 2.6667 | 2.625 |
| 5 | 3.3333 | 3.375 |

- **Playback** is off by 40 ticks, which is 25 ms at 100 BPM.
- **Notation is unusable.** Groove Studio's ABC writer prints `[^g5F5]^g3 z3^g5`: dotted and double-dotted notes, no triplet.

## 2. What already works (measured, not assumed)

I rendered three test bars through the app's own pipeline: `parseGroove` → `grooveAbc` → abc2svg 1.3.2, plus `grooveEvents` for timing.

**1. The grid `division: 48` represents mixed rhythms exactly, and it is valid Groove Studio v1 data.**
- It has 48 slots per whole note, which is 12 slots per quarter note:

  | Note | Slots |
  |---|---|
  | 8th note | 6 |
  | 16th note | 3 |
  | 8th-note triplet | 4 |
  | 16th-note triplet (sextuplet) | 2 |
  | quarter-note triplet | 8 |

- The schema allows it (`enum [4, 8, 12, 16, 24, 32, 48]`), and Groove Studio accepts and plays it.
- `events.ts` places it exactly at PPQ 960, with 80 ticks per slot. The user's bar, written at `Div=48`, plays at ticks 0, 960, 1920, **2560, 3200**. Those are exact.

**2. Groove Studio's ABC writer already chooses straight or triplet notation beat by beat** on triplet grids (`src/core/notation/abc.ts`, around lines 230–300):
- a beat whose notes sit on the quarter, 8th or 16th positions is written straight (`plainBeat`);
- any other beat gets a tuplet mark: `(3` for 8th triplets, `(6` for 16th triplets.

   For example, this bar renders correctly today, with "3" and "6" over the beams:
   ```
   ?TimeSig=4/4&Div=48&H=|x--x--x--x--x---x---x---x-----x-----x-x-x-x-x-x-|&S=|------------o-----------------------o-----------|&K=|o-----------------------o-----------------------|
   ```
   abc2svg draws four 16ths | an 8th triplet with "3" | two 8ths | a sextuplet with "6".

**3. abc2svg 1.3.2 already draws tuplets the way drum charts do.**
- Its `%%tuplets` setting takes three values; the default is `0 0 0`:
  - *when*: 0 means automatic; 1 never; 2 always draw a bracket;
  - *what*: 0 draws a bracket; 1 a slur (not coded in 1.3.2);
  - *value*: 0 shows the number p; 1 shows nothing; 2 shows "p:q".
- With the defaults, beamed triplets get just the number, and unbeamed ones (quarter-note triplets, groups with rests) get a bracket with the number. That's the usual convention.
- Source: `draw_tuplet` in `src/vendor/abc2svg-1.js`.

**4. The internal resolution is already enough.**
- PPQ 960 = 10 × 96, so it holds 32nds, 8th and 16th triplets, quarter-note triplets, 32nd triplets and quintuplets exactly.
- **Moving to 96 PPQN is not needed.** The error came from the *input grid* (`division: 32`), not from the tick resolution.

## 3. What does not work yet

**Quarter-note (and half-note) triplets are not drawn as such.**
- The writer looks at one beat at a time. A triplet that spans two beats therefore comes out as two 8th-note triplet groups with rests:
  ```
  (3:3:3[^g4F4]z4^g4 (3:3:3z4^g4z4
  ```
- The timing and the rhythm are correct, but drummers expect three quarter notes under one bracket "3".

**Some rhythms can't be written in the v1 format at all:**
- **32nd notes in the same song as triplets.** That needs 24 slots per quarter (`Div=96`), and Groove Studio's schema stops at 48.
- **Quintuplets and septuplets.**
- **A triplet whose bracket includes rests the note positions can't reveal.** For example, a quarter-note triplet where only the first note sounds looks like a plain quarter note.

## 4. Decisions

| # | Decision | Recommendation |
|---|---|---|
| D1 | Keep Groove Studio's v1 Song JSON. Songs with triplets use `division: 48` (the whole song: Groove Studio requires one grid per song). | **Yes.** No format change, the songs still open in Groove Studio, and timing is exact. |
| D2 | Quarter-note and half-note triplets: change Groove Studio's writer (`GrooveScribe-mobile/js/abcNotation.js`) first, then port the same change and re-pin the reference copy. Both writers stay byte-identical. | **Decided (option 2, 2026-12-13).** Both apps get the better notation, and the golden test keeps covering everything with no exception list. |
| D3 | 32nds mixed with triplets, quintuplets, and explicit tuplet hints are out of scope for v1. | **Approved (2026-12-14).** They need a Groove Mate extension: a bar overlay, designed in `tuplets-pr3.md`. |
| D4 | Keep PPQ 960; don't introduce 96 PPQN. | **Yes.** 960 is a superset of 96. |

## 5. Work, in PRs

### PR 1: author triplets on the 48 grid (no rendering change)

**Docs** (`docs/song-json-guide.md`): add a section "Triplets and mixed rhythms":
- use `division: 48` for any song that has triplets anywhere;
- the slot table from §2, with each lane at 48 characters per 4/4 bar;
- the user's bar as a worked example: `H=|x-----------x-----------x-------x-------x-------|`;
- what can't be written (§3).

**Rule for the transcription prompt and tool:** "if any bar has triplets, write the whole song at `division: 48`; never approximate triplets on 16 or 32".

**The same guidance in GrooveScribe-mobile:** its song JSON format docs (the open `docs/song-json-format` branch there) should say the same, so both projects document one rule.

**Example:** `examples/mixed-triplets.json`, a 4–8 bar song with:
- straight 16ths, 8th triplets and sextuplets in one bar;
- a bar with a quarter-note triplet on beats 3–4;
- a triplet fill on the toms;
- kick and snare under all of it.

**Import warnings** (`src/core/groove/validate.ts`, warnings only, never errors):
- *Approximated triplet* on a non-triplet grid (16 or 32). Flag runs of onsets whose gaps on the 1/32 grid follow triplet roundings:
  - 3-3-2 (or a rotation of it) inside one beat;
  - 5-6-5 (or a rotation of it) across two beats.
  
  The message: "bar N, beat B looks like a triplet written on the 1/32 grid; use division 48 for exact triplets". Tune it so it doesn't fire on the seeded corpus or the examples, and assert that in a test.
- *Swing on a triplet grid.* First check what Groove Studio does with `Swing` at `Div=12/24/48`. The `events.ts` swing loop doesn't exclude triplet grids, and swing in groups of four grid steps would distort triplets. If it distorts them, warn.

**Optional script:** `scripts/regrid.ts` converts a song from `division` 16 or 32 to 48:
- straight positions map exactly (16 → ×3; 32 → ×1.5, only on even 32nds);
- approximated triplets snap to the nearest multiple of 4, or of 8 for quarter-note triplets;
- it reports and refuses real 32nd notes (odd 32nds) and any notes that would collide.

**Tests:**
- unit tests for both warnings (they fire on the user's bar and stay silent on the corpus);
- the example plays at exact ticks (`grooveEvents`);
- `buildNoteMap` on the example: `unmatched === 0`, `missing === 0`, every onset exact;
- e2e: import the example, it renders, and Play reaches bar 2.

### PR 2: quarter-note and half-note triplets in both ABC writers (D2: option 2)

The change is made in Groove Studio first, then ported, so the two writers stay byte-identical and the golden test keeps covering everything.

**Step A, in `piupiuisland/GrooveScribe-mobile`** (local `../GrooveScribe-mobile`):
1. Branch from `main`, not from the `docs/song-json-format` branch that's checked out locally now.
2. Change `js/abcNotation.js`, in the triplet branch of its per-beat loop (around lines 360–405: `notes_in_triplet_group`, `faker_sub_division`). Apply the rule below.
3. Add tests to its Vitest suite (`tests/`, `npm test`): ABC snapshots for the cases in "Tests" below, and the existing snapshots unchanged. Any other snapshot change means the rule fired where it shouldn't.
4. Check it in the Groove Studio app by eye: the editor, the song sheet and the PDF export all draw a quarter-note triplet under one bracket. The PDF goes through the same writer.
5. Open a PR there, get it merged, and note the merge commit.

**Step B, in Groove Mate:**
1. Re-pin the reference copy:
   - copy the new `js/abcNotation.js` into `tests/reference/groovestudio/js/`;
   - update the commit in `tests/reference/groovestudio/README.md` and `THIRD_PARTY.md` (now `7931695`).
   
   If other pinned files changed upstream since `7931695`, re-copy them all from the new commit and let the golden tests show any differences. Don't mix commits.
2. Port the same change to `src/core/notation/abc.ts`, line for line where possible. Update the port header to name the new commit.
3. The golden test (1,511 queries × 4 option sets, plus 300 random song sheets) must stay byte-identical against the re-pinned original, with no exception list. Add the new cases to the corpus, so the rule is exercised more than 100 times (as the other branches are).

**Where in both writers:** the per-beat loop, in the branch for triplet grids (`subDivision % 12 === 0`). Before the per-beat cases, add a lookahead over two beats.

**Rule** (all lanes of the voice; the feet voice on its own when kick stems point down):
- The grid is 12, 24 or 48, and the meter is simple (x/4). Skip compound meters such as 6/8, where tuplets are duplets: out of scope.
- The window is two beats, starts on a beat, and lies inside the bar. Prefer beats 1 and 3 in 4/4, and allow 2.
- Every onset in the window is at a multiple of (window slots ÷ 3): 8 at `Div=48`, 4 at 24, 2 at 12.
- At least one onset is at the 2nd or 3rd triplet position; otherwise the beats are plain quarters and the existing code handles them.
- Then emit a tuplet of three quarter-length notes or rests, reusing the existing note and rest token code (chords `[..]`, accents, stickings). For example, with the writer's `L:1/32`, `(3:2:3[^g8F8]^g8^g8`. Check the writer's unit length.
- A half-note triplet works the same way over four beats in 4/4 (onsets at multiples of a third of the bar). Add it only if it costs little.

**Tuplet ratio:**
- Groove Studio writes `(n:n:n`, so q equals p. abc2svg uses q for its internal times, so its symbol times drift on triplet beats. `noteMap` already tolerates this (`barsDrift`).
- For the new branch, prefer the correct ratio `(3:2:3`. Check that the noteMap band test still passes on bars that mix both kinds.

**Counts and stickings:** label each quarter-triplet note with the 8th-triplet count at its position, using the existing "1 & a" vocabulary in `stickingCountAt`.

**Groove Studio:** the data doesn't change. Both apps now draw the quarter-note triplet the same way, with identical timing.

**Tests:**
- ABC snapshots, in both repositories:
  - the user's bar;
  - a quarter-note triplet with a rest inside it;
  - one on beats 2–3;
  - a bar mixing a quarter-note triplet with straight 16ths;
  - kick stems down, with the triplet in the hands voice only.
- Groove Mate's golden test stays byte-identical against the re-pinned original, with no exceptions.
- abc2svg renders it without errors, and the note map has 0 unmatched, 0 missing, and exact onsets.
- An e2e screenshot of the example bar, compared once by eye, then as a stored image if the project adopts visual tests.

**Docs:**
- ARCHITECTURE §5: the ABC is still byte-identical to Groove Studio's, now at the new commit.
- The header of `abc.ts`: the new origin commit, and the modification date (GPL-2 §2a).
- The changelog or docs in GrooveScribe-mobile: mention the quarter-note triplet notation.
- PLAN Phase 1 or 3: tick the item.

### PR 3 (design only, later): what v1 can't express

Two options, both outside Groove Studio's record (DATA_FORMAT §1, principle 2):

- **(a) Notation hints next to the record.** The Groove Mate project would store hints such as `{partId, blockId, measure, beat, span: 2, tuplet: "3:2"}`. They let the writer choose a tuplet where the note positions are ambiguous (rests inside a bracket). They would export in `.groovemate` bundles, and Groove Studio ignores them.
- **(b) A native Groove Mate score format (Song JSON v2)** with per-note durations and tuplets, like MusicXML's `<time-modification>` and `<tuplet>`. It would cover 32nds mixed with triplets, quintuplets and septuplets. Export to Groove Studio would be lossy, and it would warn.

Only start this when real songs need it. **Designed in `docs/plans/tuplets-pr3.md`:** option (a) is kept as hints, and option (b) is replaced by a bar overlay next to the record.

## 6. Acceptance criteria (the requested features)

| Requirement | How it's met |
|---|---|
| Mixed straight and triplet rhythms | `division: 48` (PR 1); the writer already switches beat by beat |
| Eighth-note triplets (and sextuplets) | Already correct at 12/24/48; documented and tested in PR 1 |
| Quarter-note triplets | PR 2: `(3:2:3`, three quarter notes under one bracket, when every note of the voice in the two beats is on their thirds; otherwise 8th-note triplets as before |
| Correct tuplet bracket and the number 3 | abc2svg defaults: the number over beamed groups, a bracket when unbeamed |
| Exact triplet playback | PPQ 960 + `division: 48`: exact ticks, tested in PR 1 |

## 7. Risks

- **The approximated-triplet heuristic could flag real 3-3-2 rhythms.** Mitigation: it's a warning only, tested against the corpus.
- **Some patterns are ambiguous.** In two beats with onsets only at slots 0 and 16, the reading could be a quarter-note triplet or 8th triplets. The rule above picks the quarter-note triplet. Revisit with hints (PR 3) if teachers object.
- **Lanes get long.** 48 characters per 4/4 bar is verbose for people writing JSON by hand, but fine for a transcription tool. The regrid script helps with existing songs.
