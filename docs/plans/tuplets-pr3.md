# Tuplets PR 3: rhythms beyond the 1/48 grid (design)

Status: design for review (2026-12-14). It follows `docs/plans/tuplets.md` (PRs 1 and 2 are merged). Decision D3 is approved: these rhythms stay out of Groove Studio's v1 record and live in a Groove Mate extension. Nothing here is built yet. Build it when real songs need it (see §8).

## 1. What it covers

What the 1/48 grid can't hold, from `tuplets.md` §3:

| Rhythm | Why the 1/48 grid can't hold it |
|---|---|
| 32nd notes in a song that also has triplets | needs 24 steps per beat; Groove Studio's grid stops at 12 |
| Quintuplets (5 in a beat) and septuplets (7) | 5 and 7 don't divide 12 |
| 32nds or 16ths inside a quarter-note triplet | the inner notes fall between the 48 grid's steps |
| A triplet bracket over rests the notes can't reveal | the grid stores onsets only, so the writer can't tell `x - -` (a quarter) from a triplet with two rests |

Out of scope: meter or tempo changes inside a song, grace notes beyond Groove Scribe's flam and drag, and dynamics. They are separate features.

## 2. Constraints

1. **The Groove Studio record stays verbatim** (DATA_FORMAT §1, principle 2). Groove Studio's restore drops unknown fields inside a record. It reads only `kind`, `schemaVersion` and `grooves` at the top of a backup file. Checked in `js/studio/library.js` `parseBackup` at `e6e00b1`.
2. **A song still opens in Groove Studio.** It plays and prints the nearest 1/48 approximation there. It must never be refused.
3. **Bars, meter and parts come from the Groove Studio record.** Sync anchors, loops and practice settings address `(partId, pass, measure, offsetQuarters)`. The extension may only change what happens *inside* a bar, so none of them move.
4. **Songs without the extension are unchanged.** Their ABC stays byte-identical to Groove Studio's, and the golden tests keep proving it.
5. **People and LLMs write it by hand.** It keeps the lane-string style of the Song JSON guide.

## 3. Options considered

| Option | Verdict |
|---|---|
| (a) Notation hints next to the record (`tuplets.md` PR 3) | Kept, as one kind of entry in the overlay below. Alone it can't fix timing. |
| (b) A native score format (Song JSON v2), with per-note durations as in MusicXML | Rejected for now. It replaces the whole pipeline (parse, events, ABC, note map). It loses lane editing and Groove Studio compatibility. It is a lot of work for a few bars per song. |
| (c) A finer Groove Studio grid (`Div=96` or more) | Rejected. It needs a Groove Studio schema change. 5 and 7 still don't fit (a beat would need 840 steps), and the lanes become unreadable. |
| **(d) A bar overlay** | **Chosen.** Exact bars and hints are stored next to the record and keyed by part, block and bar. Groove Studio sees the approximation; Groove Mate plays and prints the overlay. |

## 4. The bar overlay

### 4.1 In a Song JSON file

A top-level `grooveMate` key sits next to `grooves`. Groove Studio ignores it, and Groove Mate reads it.

```json
{
  "kind": "groove-studio-backup",
  "schemaVersion": 1,
  "grooves": [ { "id": "s-…", "kind": "song", "song": { "division": 48, "parts": [ … ] } } ],
  "grooveMate": {
    "version": 1,
    "bars": [
      {
        "record": "s-…", "part": "p-verse", "block": "b-1", "bar": 2,
        "grid": "4 5 6 8",
        "H": "|xxxx|xxxxx|x-x-x-|xxxxxxxx|",
        "S": "|----|-----|------|o-------|",
        "K": "|o---|-----|o-----|--------|"
      },
      { "record": "s-…", "part": "p-fill", "block": "b-1", "bar": 1,
        "tuplets": [ { "beat": 3, "beats": 2, "notes": 3 } ] }
    ]
  }
}
```

- **Address:** `record` (the record id), `part` and `block` (Groove Studio's own ids), and `bar` (1-based, inside the block). Ids, not positions, so moving a part doesn't break it.
- **An exact bar** has a `grid` and lanes.
  - `grid` lists the beats' subdivisions, separated by spaces:
    - `4` means four equal steps in one beat (16ths);
    - `5` is a quintuplet, `6` a sextuplet, `7` a septuplet, `8` 32nds;
    - `3` is an 8th-note triplet;
    - `n/k` spreads n steps over k beats: `3/2` is a quarter-note triplet, `6/2` a quarter-note triplet split into 8ths.
  - The spans must add up to the bar's beats: 4 in 4/4, counted in the meter's beats.
  - Lanes use the Groove Scribe names (`H S K T1–T4 C1 C2 Stickings`) and characters. Each lane has one segment between `|` per grid entry, with that entry's number of steps. A missing lane is empty.
- **A hint** has `tuplets` only. Each entry is `{beat, beats, notes}`, with `beat` 1-based. The bar's notes still come from the record. The writer draws one bracket of `notes` over `beats` beats, with rests in it, and must check that every onset in the span falls on one of its notes. A bar has either lanes or hints, never both.
- **Simple meters only (x/4)** in version 1. In 6/8 the beat is a dotted quarter and the tuplets are duplets; leave that for later.

### 4.2 In a Groove Mate project and bundle

- **`ScoreSource.extension?: ScoreExtension`.** It holds the `grooveMate` object as imported, plus `recordHash`: the `scoreHash` of the record it was written for. Older readers keep unknown fields (principle 4), so no `schemaVersion` bump is needed.
- **Bundle:** an optional `score/extension.json`, and `score.extensionPath?` in the manifest. Older readers ignore unknown files and fields, so `formatVersion` stays 1. An older Groove Mate opening such a bundle shows the approximation, which is the right fallback.
- **`scoreHash` stays the record's hash.** Editing the overlay doesn't invalidate sync maps, because bars don't move (constraint 3). `extensionHash` is kept beside it, so the UI can say "the notation changed" when it does.
- **Export to a Song JSON file:** the record plus the `grooveMate` key, so the round trip loses nothing.

### 4.3 The record must match its overlay

The record's bar is the approximation Groove Studio plays, so the two must agree.
- Every overlay onset, rounded to the nearest 1/48 slot, must be a record onset in the same lane, and the reverse. Two overlay notes that round to one slot count as one.
- On import, a mismatch is a **warning**: "bar 2 of Verse differs from its exact version; Groove Mate plays the exact one". The record isn't changed. A stale overlay is still used, because it is the more exact source, and the warning says so.
- If the record no longer has that part, block or bar (the teacher re-imported a changed song), the entry is **orphaned**. It is listed, not used, and never silently deleted. That is the same rule as sync anchors (DATA_FORMAT §4).
- **`scripts/overlay.ts song.json`** writes the approximation into the record from the overlay: the nearest 1/48 slot, with `division` 48 for the whole song as PR 1 requires. An author then only writes the exact bar, and the script makes the file consistent. It refuses where two overlay notes would land on one slot in the same lane, and names the bar.

## 5. Playing and drawing an overlay bar

### 5.1 Timing

- **Ticks.** A step's tick is `barStart + spanStart·960 + i·(960·beats/steps)`, rounded to the nearest tick.
  - 960 is divisible by 2, 3, 4, 5, 6 and 8, so those are exact.
  - Septuplets round by at most half a tick: 0.3 ms at 100 BPM.
  - PPQ stays 960. Ticks are derived and never stored (principle 6).
- **`events.ts`:** an overlay bar's events come from its lanes. Each character becomes the same MIDI note and velocity that `events.ts` already uses, the open hi-hat choke included. The record's events for that bar are dropped.
- **Swing** doesn't apply in overlay bars. The import check warns if the record has `Swing`, as PR 1 does for triplet grids.
- **Clicks and `ScoreTimeline`** don't change, since the meter and bar lengths are the record's.

### 5.2 Notation

- **Who writes what.** Groove Mate gets its own writer for overlay bars, `notation/overlayAbc.ts`, which is not a port. Every other bar is written by the Groove Studio port as today, and is byte-identical to Groove Studio's.
- **Splicing.** The port writes each voice measure by measure, separated by `|`. The overlay bar's text replaces the record's text, one measure per voice: Stickings, Hands, Feet. Line breaks, part headings and repeat signs stay the port's.
- **Spans:**
  - Each grid entry becomes one beam group. Its tuplet mark is `(p:q:r`, where `p` is the steps, `q` the normal count (5, 6 and 7 in a beat → 4; 3 → 2; `3/2` → 2; `6/2` → 4), and `r` the number of notes and rests actually written.
  - Steps that aren't tuplets have no mark: `4`, `8`, and `2` in one beat.
  - Rests are merged where the lane is silent, as the port does: `x--x` becomes `^g3^g1`, still with `L:1/32`. Inside a tuplet, note lengths count tuplet steps.
- **Stickings voice:** it gets the same tuplet with its bracket hidden (`[I:tuplets 1 0 0]` … `[I:tuplets 0 0 0]`), as in PR 2. Otherwise the 5, 6 or 7 is drawn twice.
- **Feet voice** (kick stems down): it gets the same spans. Each voice must last exactly as long as the others in every span, which is the lesson of Groove Studio #17.
- **Hints:** the writer emits one tuplet of `notes` over `beats` beats. It writes the record's onsets as notes at the matching positions and fills the rest with rests (`z`).
- **abc2svg 1.3.2 draws all of this.** Checked by rendering 2026-12-14: `(5:4:5`, `(7:4:7`, `(6:4:6`, 32nds next to them, and a quarter-note triplet with 8ths inside it. It printed no errors.

### 5.3 Note map

`noteMap.ts` matches drawn notes to sounding slots in order, voice by voice. For an overlay bar, the slots become the overlay's onsets, as ticks instead of grid slots:
- `soundingSlots` takes a list of `(measure, tick)` per voice, from the record or from the overlay;
- `expectedOnsets` in the tests does the same;
- the rest is unchanged: order matching, bar ends, the box shared with the hands note (#14).

## 6. Import, guide and UI

- **`validate.ts`** checks the `grooveMate` key:
  - the version (a newer one is refused with "update Groove Mate", principle 3);
  - addresses that resolve, the grid summing to the bar's beats, and lane lengths;
  - the lane characters, and the record agreeing with the overlay (§4.3).
  
  Problems are reported in the same "where, message" form, for example "Verse, bar 2: the grid "4 5 6" is 3 beats; the bar has 4".
- **Song JSON guide:**
  - a new section, "Beyond the 1/48 grid", with a worked bar for each rhythm in §1 and a short checklist;
  - the PR 1 list of what can't be written becomes "write these with an exact bar".
- **Example:** `examples/beyond-48.json`, with a quintuplet fill, 32nds next to triplets, a septuplet, and a hint over a rest-heavy quarter-note triplet.
- **UI:** the score view marks overlay bars with a small dot, so the teacher knows Groove Studio shows them approximated. There is no overlay editor in this PR; files are written by hand or by an LLM.

## 7. Tests

- **Golden tests** (`abc.test.ts`, `groove-port.test.ts`, `events.test.ts`): unchanged and byte-identical for every song without an overlay.
- **Overlay ABC snapshots:** each grid kind, rests inside tuplets, the stickings and counts, kick stems up and down, and a hint.
- **abc2svg:** each snapshot renders with no errors. The note map reports 0 unmatched, missing or misplaced, and onsets at the overlay's ticks.
- **Ticks:** exact for 3, 5, 6 and 8, and within half a tick for 7.
- **§4.3 checks:**
  - a matching record is quiet, and a stale one warns;
  - an orphaned entry is listed;
  - `scripts/overlay.ts` makes a file consistent, and refuses a collision.
- **Round trips:** Song JSON → project → bundle → project → Song JSON, with the overlay unchanged. An older bundle reader fixture keeps the unknown file.
- **Groove Studio restores the file:** the reference harness's `parseBackup` accepts a file with the `grooveMate` key and returns the records unchanged.
- **E2E:** open the example, see the dot on an overlay bar, and Play reaches the bar after it.

## 8. PRs, when needed

Start when a real song needs one of the §1 rhythms. Until then, the PR 1 warnings and the guide cover it.

1. **PR 3a: data and playback.**
   - Types, import checks (§6) and project/bundle storage (§4.2).
   - The overlay's events (§5.1).
   - `scripts/overlay.ts`, the guide section and the example. Overlay bars are drawn as the record's approximation for now, with the dot.
2. **PR 3b: notation.** `overlayAbc.ts`, splicing, the note map from ticks, and the snapshot and render tests (§5.2, §5.3).
3. **PR 3c: hints.** The `tuplets` entries in the writer, with their check.

Each PR updates DATA_FORMAT (§3.1 and §6), ARCHITECTURE (the module map and §5), and this plan's status.

## 9. Open questions for the owner

1. **Who writes the approximation?** Recommended: the author writes only the exact bar, and `scripts/overlay.ts` fills the record (§4.3). The alternative is to require both by hand, with the import check comparing them.
2. **Septuplets:** in, at half-tick rounding, or left out until asked for?
3. **The dot on overlay bars:** is it enough of a hint that Groove Studio prints these bars differently? Or should import also say so once, per song?

## 10. Risks

- **Two sources for one bar.** The record and the overlay can drift apart when one is edited without the other. Mitigation: the §4.3 check on every import, `scripts/overlay.ts`, and orphan listing instead of silent drops.
- **Authoring mistakes in grid strings.** Mitigation: precise import messages naming the bar and the beat count, and worked examples in the guide.
- **abc2svg layout of dense bars** (septuplets next to 32nds) may be wide. Mitigation: the snapshot renders include the densest example at the PDF width (560).
- **The writer splice** assumes one `|` per measure in each voice. The port keeps that, and a test asserts it for every song in the corpus.
