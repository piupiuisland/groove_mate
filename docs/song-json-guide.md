# Writing a Song JSON file

This guide is written so that you can paste it into ChatGPT (or another assistant) together with a drum score, such as your teacher's PDF, and get back a file that Groove Mate and Groove Studio both import.

**Suggested prompt:**

> Transcribe the attached drum score into a Song JSON file. Follow the guide below exactly. Reply with the JSON only. Then list any bars you were unsure about, by part name and bar number.
>
> *(paste everything from "The rules" to the end of this page)*

The formal definition is [`schemas/song-v1.schema.json`](../schemas/song-v1.schema.json). Complete examples are in [`examples/`](../examples/).

---

## The rules

### 1. The file

A Song JSON file is a Groove Studio backup that holds one song:

```json
{
  "kind": "groove-studio-backup",
  "schemaVersion": 1,
  "grooves": [
    {
      "schemaVersion": 1,
      "id": "a-unique-id",
      "kind": "song",
      "name": "Song title",
      "folder": null,
      "song": {
        "version": 1,
        "numBeats": 4,
        "noteValue": 4,
        "division": 16,
        "tempo": 96,
        "metronome": false,
        "showTempo": true,
        "parts": [ … ]
      }
    }
  ]
}
```

- Use exactly the field names shown. **Add no other fields** (no "artist", "comment", "bpm"…): they would be lost. The artist and arrangement are entered in Groove Mate after import.
- `id`: any unique string of letters, digits, `-` and `_` (a UUID is fine).
- `name`: the song title, for example `"Billie Jean (teacher's version)"`.

### 2. Meter, grid and tempo

| Field | Meaning | Values |
|---|---|---|
| `numBeats` | time signature top | 4 in 4/4, 3 in 3/4, 6 in 6/8, 12 in 12/8 … |
| `noteValue` | time signature bottom | `4` or `8` |
| `division` | the grid: the shortest note written | `8` = eighth notes, `16` = sixteenths, `32` = thirty-seconds, `4` = quarters (only x/4); triplet grids `12`, `24`, `48` |
| `tempo` | beats per minute, whole number, 30–240 | in 6/8, 9/8 and 12/8 count **dotted quarters** (♩. = 60 → `60`) |

Pick the **smallest grid that holds every note** of the song: `16` if there are any sixteenth notes, otherwise `8`. **If any bar has triplets, use `48` for the whole song** (§6). The whole song uses one meter and one grid.

**Steps per bar** = `division ÷ noteValue × numBeats`:

| Meter | `division` 8 | `division` 16 | `division` 12 (8th triplets) | `division` 48 (mixed, §6) |
|---|---|---|---|---|
| 4/4 | 8 | 16 | 12 | 48 |
| 3/4 | 6 | 12 | 9 | 36 |
| 6/8 | 6 | 12 | — | — |
| 12/8 | 12 | 24 | — | — |

### 3. Parts and repeats

`parts` lists the song in playing order. Each part:

```json
{ "id": "p-verse", "label": "Verse", "repeat": 2, "blocks": [ … ] }
```

- `id`: unique in the song, for example `p-intro`, `p-verse`, `p-chorus-2`. Never reuse or change an id later: sync points in Groove Mate refer to it.
- `label`: the part name printed on the score (`"Intro"`, `"Verse"`, `"Chorus"`, `"Fill"`), at most 40 characters, no double quotes. Use `""` for no name.
- `repeat`: how many times the part is played in a row, 1–8. A verse written once with "×2" is one part with `"repeat": 2`.
- If the same music comes back later (a second chorus after the bridge), write it again as a new part with its own id.

### 4. Blocks: the notes

A part's bars are stored in **blocks of 1 or 2 bars**. Use 2-bar blocks; if a part has an odd number of bars, its last block has 1 bar.

```json
{ "id": "b-verse-1", "query": "?TimeSig=4/4&Div=16&Measures=2&H=|x-x-x-x-x-x-x-x-|x-x-x-x-x-x-x-x-|&S=|----o-------o---|----o-------o---|&K=|o-------o-o-----|o-o-----o-------|" }
```

- `id`: unique in the song, for example `b-verse-1`, `b-verse-2`.
- `query` is one line, built in this order:
  1. `?TimeSig=4/4` — the song's meter;
  2. `&Div=16` — the song's grid;
  3. `&Measures=2` — bars in this block, `1` or `2`;
  4. the drum lanes, each `&LANE=|bar 1|bar 2|`.
- Each lane appears once in a query.
- **`H`, `S` and `K` are always required**, even when a lane is empty (`|----------------|`). A missing lane is filled with a default beat, not silence.
- Every bar of every lane has **exactly** the number of steps from §2: one character per step, `|` between bars and at both ends.
- Add the other lanes (`T1`…`T4`, `C1`, `C2`, `Stickings`) only when they have notes.

### 5. Lane characters

`-` is a rest in every lane.

| Lane | Instrument | Characters |
|---|---|---|
| `H` | hi-hat / ride line (right hand) | `x` closed hi-hat · `X` accented hi-hat · `o` open hi-hat · `+` hi-hat closed with the foot · `r` ride · `b` ride bell · `c` crash · `m` cowbell |
| `S` | snare | `o` normal · `O` accent · `g` ghost note · `f` flam · `d` drag · `x` cross-stick · `b` buzz roll |
| `K` | bass drum | `o` kick · `x` hi-hat with the foot · `X` kick and hi-hat foot together |
| `T1` | high tom | `o` |
| `T2` | mid tom | `o` |
| `T3` | low tom | `o` |
| `T4` | floor tom | `o` |
| `C1` | crash (left) | `x` |
| `C2` | crash (right) | `x` |
| `Stickings` | sticking under the notes | `R` · `L` · `B` (both) · `c` (count) |

- A crash together with the hi-hat: put the crash in `C1`, so `H` can keep its note on the same step.
- The hi-hat line holds one sound per step: ride and hi-hat on the same step is not possible.

### 6. Triplets and mixed rhythms

Use `"division": 48` for **any song that has triplets anywhere**, even in one bar. **Never approximate triplets on the 16 or 32 grid**: they then play up to a third of a 32nd off (25 ms at 100 BPM) and print as dotted notes.

At `48`, a quarter note has **12 steps**, and every common rhythm falls exactly on a step (x/4 meters):

| Rhythm | Steps apart | Positions in a beat (0–11) |
|---|---|---|
| quarter notes | 12 | 0 |
| 8th notes | 6 | 0, 6 |
| 16th notes | 3 | 0, 3, 6, 9 |
| 8th-note triplet | 4 | 0, 4, 8 |
| 16th-note triplet (sextuplet) | 2 | 0, 2, 4, 6, 8, 10 |
| quarter-note triplet (over 2 beats) | 8 | 0, 8, 16 of the 24 steps of the two beats |

A 4/4 bar is 48 characters in every lane. Straight and triplet beats mix freely in one bar; Groove Mate and Groove Studio write each beat straight or as a triplet from where its notes fall.

Example: quarter notes on beats 1 and 2, then a quarter-note triplet over beats 3–4 (steps 24, 32, 40), with snare on 2 and 4 and kick on 1 and 3:

```
H=|x-----------x-----------x-------x-------x-------|
S=|------------o-----------------------o-----------|
K=|o-----------------------o-----------------------|
```

The sheet draws a quarter-note triplet as three quarter notes under one "3" when nothing else plays between its notes. Here the snare on beat 4 falls between them, so beats 3 and 4 are drawn as two 8th-note triplets; both play the same. With the kick stems down (a Groove Studio setting), the kick is written on its own, so a quarter-note triplet played by the kick alone gets its own "3" under whatever the hands play.

`examples/mixed-triplets.json` has more: 16ths, 8th triplets, 8ths and a sextuplet in one bar, a shuffle, and a triplet fill on the toms.

What can't be written in this format (list such bars in your answer instead):
- **32nd notes in a song that also has triplets** (that would need a 96 grid);
- quintuplets, septuplets and other tuplets than 3 and 6;
- a triplet bracket whose notes are mostly rests: only the notes' positions are stored, so it is written as what they look like.

Don't use `Swing=` in a song on a triplet grid: it delays every other step and bends the triplets.

### 7. Worked example

Score: 4/4, ♩ = 96, sixteenth notes. Intro (2 bars, crash on beat 1, no hi-hat), Verse ×2 (8th-note hi-hat), and a 1-bar tom fill.

```json
{
  "kind": "groove-studio-backup",
  "schemaVersion": 1,
  "grooves": [
    {
      "schemaVersion": 1,
      "id": "my-first-song",
      "kind": "song",
      "name": "My First Song",
      "folder": null,
      "song": {
        "version": 1,
        "numBeats": 4,
        "noteValue": 4,
        "division": 16,
        "tempo": 96,
        "metronome": false,
        "showTempo": true,
        "parts": [
          {
            "id": "p-intro",
            "label": "Intro",
            "repeat": 1,
            "blocks": [
              { "id": "b-intro-1", "query": "?TimeSig=4/4&Div=16&Measures=2&H=|----------------|----------------|&S=|----o-------o---|----o-------o---|&K=|o-------o-------|o-------o-------|&C1=|x---------------|----------------|" }
            ]
          },
          {
            "id": "p-verse",
            "label": "Verse",
            "repeat": 2,
            "blocks": [
              { "id": "b-verse-1", "query": "?TimeSig=4/4&Div=16&Measures=2&H=|x-x-x-x-x-x-x-x-|x-x-x-x-x-x-x-x-|&S=|----o-------o---|----o-------o---|&K=|o-------o-o-----|o-o-----o-------|" }
            ]
          },
          {
            "id": "p-fill",
            "label": "Fill",
            "repeat": 1,
            "blocks": [
              { "id": "b-fill-1", "query": "?TimeSig=4/4&Div=16&Measures=1&H=|----------------|&S=|oooo------------|&K=|o-------o-------|&T1=|----oooo--------|&T2=|--------oo------|&T4=|----------oooooo|" }
            ]
          }
        ]
      }
    }
  ]
}
```

### 8. Check before answering

- [ ] Only the fields shown above; `schemaVersion` is `1`; `tempo` is a whole number.
- [ ] Every block's `TimeSig` and `Div` equal the song's `numBeats/noteValue` and `division`.
- [ ] `Measures` is 1 or 2 and matches the number of bars in each lane.
- [ ] Every block has `H`, `S` and `K`.
- [ ] Every bar has exactly the right number of steps (§2). Count them.
- [ ] If any bar has triplets, `division` is `48` everywhere, and no triplet is rounded onto 16 or 32 (§6).
- [ ] All part ids are unique, and all block ids are unique.
- [ ] At most 200 blocks in the whole song.
- [ ] The parts, in order and with their repeats, play the whole song from start to end.

---

## Notes for people

- Groove Mate checks every import and lists each problem by part and bar ("Verse, bar 3: 15 steps, expected 16"). Fix those in the JSON, or load the file in Groove Studio (My Grooves → **Restore**), fix the bars in its editor, and save a new file with **Back up**.
- Groove Studio's **Back up** button writes files in this same format. It also writes `exportedAt`, `createdAt`, `updatedAt`, a `Tempo=` inside each block, and empty `T1`/`T4` lanes when a block has crash or tom notes. All of these are optional in hand-written files; the song's `tempo` is the one that counts.
- So the worked example above is valid but shorter than Groove Studio's own form, which the files in `examples/` use. Both import unchanged; don't "fix" either to match the other.
- Groove Mate warns about triplets that look rounded onto the 1/32 grid ("Verse, bar 3: beats 3–4 look like a quarter-note triplet written on the 1/32 grid"), and about swing on a triplet grid. To move such songs to `48`, run `node scripts/regrid.ts song.json` (it writes `song.48.json`): straight notes keep their places and rounded triplets snap to exact ones, including triplets played across drums. Only the songs and grooves with rounded triplets move; `--all` moves every one on a straight grid in x/4. If a song with triplets also has real 32nd notes or swing, it says so and writes nothing.
- In 6/8, 9/8 and 12/8 the tempo counts dotted quarters, as in Groove Studio. Inside a block, `Tempo=` (when present) is in quarter notes, so ♩. = 60 is written `Tempo=90`.
