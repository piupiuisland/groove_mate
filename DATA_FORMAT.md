# Groove Mate: data formats

Status: **proposal for review**. All schemas are version 1. TypeScript types are normative. JSON examples are illustrative.

## 1. Principles

1. **Four separate kinds of data:** score, audio, sync and practice settings. Each can be replaced without touching the others:
   - a new score version keeps the recording;
   - a different recording keeps the score and the practice settings;
   - sync belongs to a (score, recording) pair.
2. **Groove Studio data is stored verbatim.** The Groove Studio record (`schemaVersion: 1`) sits inside a Groove Mate project exactly as Groove Studio's own restore produces it (which drops fields it doesn't know). The one exception: repeated part or block ids inside a song get new ones on import (§2). Groove Mate never adds fields to it, because Groove Studio's `parseBackup` drops unknown fields and rejects `schemaVersion > 1`.
3. **Versioning:** every persisted object carries an integer version (`schemaVersion` or `formatVersion`).
   - Readers accept versions ≤ their own and **reject newer ones loudly**: "made by a newer Groove Mate, please update".
   - Migrations are pure `vN → vN+1` functions with fixture tests.
   - Writers always write the current version.
4. **Unknown fields** inside Groove Mate objects are kept on load and written back, so a newer minor writer's data survives an older reader.
5. **Ids** are `crypto.randomUUID()`. Groove Studio's own part and block ids (`p-…`, `b-…`) are used as-is for anchoring.
6. **Times:**
   - recording time is seconds (float);
   - musical position is `(partId, pass, measure, offsetQuarters)`;
   - played ticks (PPQ 960) are derived and never stored as the source of truth.

## 2. Groove Studio compatibility contract

Groove Mate reads and writes these exactly (source: `../GrooveScribe-mobile/js/studio/library.js`, `song.js`; see RESEARCH.md §4).

```ts
/** Groove Studio library record, schemaVersion 1. Stored verbatim; never extended by Groove Mate. */
type GSRecord = GSGrooveRecord | GSSongRecord;

interface GSGrooveRecord {
  schemaVersion: 1;
  id: string;
  name: string;
  folder: string | null;
  query: string;              // Groove Scribe query, starts with "?", e.g. "?TimeSig=4/4&Div=8&Tempo=80&Measures=1&H=|xxxxxxxx|&S=…&K=…"
  practice?: object;          // Groove Studio practice settings; preserved, not interpreted
  createdAt: number;          // ms epoch
  updatedAt: number;
  [unknown: string]: unknown; // preserved
}

interface GSSongRecord {
  schemaVersion: 1;
  id: string;
  kind: 'song';
  name: string;
  folder: string | null;
  song: GSSong;
  createdAt: number;
  updatedAt: number;
}

interface GSSong {
  version: 1;
  numBeats: number;           // time signature top, positive int (studio offers 2,3,4,5,6,7,9,12)
  noteValue: number;          // time signature bottom (4 or 8 in the studio)
  division: number;           // grid 4|8|16|32 (12|24|48 triplets parse but are not authored)
  tempo: number;              // COUNTED beats per minute (dotted quarters in 6/8, 9/8, 12/8), 30..240
  metronome: boolean;
  showTempo: boolean;
  parts: GSPart[];            // ≥ 1
}
interface GSPart  { id: string; label: string /* ≤ 40, no " \n \r */; repeat: number /* 1..8 */; blocks: GSBlock[] }
interface GSBlock { id: string; query: string /* 1–2 measures, meter/division equal to the song's */ }
```

**Rules Groove Mate applies on import.** These are identical to `normalizeSong` / `validBlock`, so both apps agree on what a song is:
- `parts` is an array, and `numBeats`/`noteValue`/`division` are positive integers. Otherwise the record is rejected.
- A block is dropped if its query:
  - doesn't start with `?` or doesn't parse;
  - has a meter or division different from the song's;
  - has fewer than 1 or more than 2 measures.
  Groove Mate **reports** each dropped block to the user instead of dropping it silently.
- Parts left empty are dropped. At most 200 blocks in total. Missing ids are generated. `tempo` defaults to 80.
- **Tempo:** `Tempo=` inside a block query is ignored; the song's `tempo` (counted beats) wins. In compound meters, quarter BPM = counted × 1.5.
- **Missing lanes:** a query without `H=`, `S=` or `K=` gets Groove Scribe's *default* pattern for that lane (`GetDefault*Groove`), not silence. Groove Mate reproduces this, and the import screen shows a warning.
- **Measure limit:** queries are limited to 10 measures by the parser. Songs are never re-serialised as one query.

**Song JSON v1** (the shared exchange format; see PLAN.md §4):
- A Song JSON file **is** a Groove Studio backup file: `{kind: "groove-studio-backup", schemaVersion: 1, exportedAt, grooves: GSRecord[]}`. Usually it holds one song record.
- It is described for people and for ChatGPT by `schemas/song-v1.schema.json` (JSON Schema 2020-12) and `docs/song-json-guide.md`.
- The schema is the **authoring contract**. It is a little stricter than the import rules above, so that a file that passes is imported unchanged by both apps:
  - record, part and block ids are required (Groove Studio would generate random ones, which breaks sync anchors);
  - every block has `H`, `S` and `K` (a missing lane becomes a default beat);
  - `tempo` is a whole number from 30 to 240 (Groove Studio rounds and clamps);
  - no extra fields (Groove Studio drops them);
  - each query parameter appears once, and every lane bar is closed with `|`;
  - part labels follow `cleanLabel` (≤ 40 characters, no `"`, no leading or trailing spaces).
- Groove Studio's own **Back up** output always passes the schema (tested).
- Some rules can't be written in JSON Schema. Groove Mate's importer checks them; Groove Studio doesn't, or hides the problem:
  - a block's meter and grid equal the song's (Groove Studio drops the block);
  - every lane has exactly `division ÷ noteValue × numBeats` steps per bar. Groove Studio ignores bar lines and reads a lane of the wrong length shifted, cut short (missing steps are rests, extra ones are dropped) or, at 2× or more, stretched or squeezed, all without saying so. A wrong total is an error; right total with misplaced bar lines is a warning, because it plays as written;
  - part ids are unique in the song, and block ids are unique in the song. Groove Studio keeps repeated ids, which would make sync anchors (`{partId, pass, measure}`) ambiguous. **Decision:** Groove Mate's import reports them and gives each later repeat a new id (`p-verse` → `p-verse-2`), so every anchor points at one place. This is the only change Groove Mate makes to a Groove Studio record, and it happens once, on import;
  - at most 200 blocks in the whole song (the schema can only limit each part; Groove Studio drops blocks past 200).
- `exportedAt`, `createdAt`, `updatedAt` and `folder` are optional, so hand-written files can leave them out.
- `examples/*.json` and the guide's worked example are tested against the schema, the strict checks, and Groove Studio's own `parseBackup` (pinned copy in `tests/reference/groovestudio/`): the records come back unchanged.

**Accepted inputs:**
- a Song JSON / Groove Studio backup file (above), where the user picks songs/grooves;
- a Groove Scribe or Groove Studio link (any host, query after the first `?`, `#…` stripped, must contain `TimeSig|H|S|K=`);
- a `.groovemate` bundle (§6).

**Export to Groove Studio:** a backup file with `schemaVersion: 1` containing only the verbatim `GSRecord`s. Groove Studio imports it with its normal merge rule (newer `updatedAt` wins, nothing deleted).

## 3. Groove Mate objects (schemaVersion 1)

### 3.1 Project

```ts
interface Project {
  schemaVersion: 1;
  id: string;                       // uuid
  title: string;                    // defaults to the score record's name
  artist: string;                   // '' allowed; Library card "Queen · 81 BPM · 48 bars"
  arrangement: string;              // e.g. "Teacher's version"; '' allowed
  folder: string | null;
  favorite: boolean;
  lastPlayedAt: number | null;      // "Recently Played"
  createdAt: number; updatedAt: number;
  score: ScoreSource;
  recordingIds: string[];           // order shown in the UI
  activeRecordingId: string | null;
  practice: PracticeSettings;
  attribution?: Attribution;
  group?: { id: string; level: 1 | 2 | 3 };  // Phase 6 levels: songs with one group id are the levels of one song
}

interface ScoreSource {
  origin: 'groove-studio-backup' | 'groove-scribe-link' | 'bundle';
  record: GSRecord;                 // verbatim
  scoreHash: string;                // "sha256:<hex>" of canonical JSON of the *normalized* song (or of the parsed groove)
  importedAt: number;
}

interface Attribution {             // free text shown in the UI, carried in bundles
  arranger?: string;                // e.g. the teacher
  notes?: string;
  recording?: { artist?: string; title?: string; source?: string };
}
```

- **`scoreHash`** detects whether a sync map was made for this exact score. Canonical JSON means sorted keys and no whitespace. It is computed over `normalizeSong(record.song)` without `id`s, so a re-import with new ids hashes the same as long as the music is the same. Ids are kept in a separate `partIds` check (§4.2). A groove (a link or a groove record) hashes its parsed music: meter, grid, bars, tempo, swing, click, the sticking/hi-hat/snare/kick/tom lanes and crashes. Its title and the order of the link's parameters don't change the hash. Project ids come from `newId()` (a UUID, with Groove Studio's fallback outside secure contexts); the hash itself needs `crypto.subtle`, so the app runs from HTTPS or localhost.

### 3.2 Recording

```ts
interface Recording {
  schemaVersion: 1;
  id: string;
  projectId: string;
  name: string;                     // original file name
  mimeType: string;                 // from the File, e.g. "audio/mpeg"
  byteLength: number;
  sha256: string;                   // "sha256:<hex>" of the original bytes; identity for bundle matching
  durationSec: number; sampleRate: number; channels: number;   // from decode (sampleRate: the rate it was decoded at, 48000, not the file's)
  addedAt: number;
  audioId?: string;                 // Phase 6 levels: the audio entry it shares (another level's recording id); absent = its own
}
// The bytes are stored separately: audio store, key = recording.audioId ?? recording.id, value = the original bytes (never re-encoded).
// Levels share one entry: it is deleted with the last recording that uses it.
```

### 3.3 Sync map

```ts
interface SyncMap {
  schemaVersion: 1;
  id: string;
  projectId: string;
  recordingId: string;
  scoreHash: string;                // score this map was made for
  mode: 'fixed' | 'anchors';
  originalBpm: number;              // recording tempo in COUNTED beats per minute, same unit as GSSong.tempo
                                    // (quarter notes; dotted quarters in 6/8, 9/8, 12/8). Decimals allowed, e.g. 119.85
  firstDownbeatSec: number;         // fixed: media time of bar 1 beat 1 (played tick 0)
  offsetSec: number;                // anchors: global shift added to every anchor (default 0); fine-tuning in 10 ms steps
  anchors: Anchor[];                // anchors mode; sorted by played order; times strictly increasing
  pauses?: SyncPause[];             // fixed mode: time the recording has before a bar and the score hasn't; absent = none
  updatedAt: number;
}

interface SyncPause {
  at: MusicalPosition;              // the bar the pause comes before (its start: offsetQuarters 0); never bar 1
  sec: number;                      // > 0: that bar and every later one come this much later;
                                    // < 0: they come earlier (the bar before is shorter, at least 20 ms long)
}

interface Anchor {
  id: string;
  at: MusicalPosition;
  timeSec: number;                  // media time, before offsetSec is added
  origin: 'tap' | 'drag' | 'nudge' | 'auto' | 'fixed' | 'import';
  locked?: boolean;                 // excluded from auto re-alignment
}

interface MusicalPosition {
  partId: string;                   // Groove Studio part id ("main" for a single groove record)
  pass: number;                     // 0-based repetition of that part (0 .. repeat-1)
  measure: number;                  // 0-based measure index within one pass of the part
  offsetQuarters: number;           // ≥ 0, < measure length in quarters (0 = downbeat)
  playedIndexHint?: number;         // played measure index when written; used only if partId no longer exists
}
```

**Semantics:**
- **Fixed mode:** `media(tick) = firstDownbeatSec + (tick / 960) / beatQuarters · 60 / originalBpm`.
  - `beatQuarters` is 1.5 in compound meters (6/8, 9/8, 12/8) and 1 otherwise, the same rule as Groove Studio's `beatQuarters`.
  - `anchors` may be kept (ignored), so switching modes loses nothing.
  - This is the repository plan's `b(t) = (t − t₀)·BPM/60`, inverted.
  - **Pauses** add their `sec` to every bar from theirs on: `media(tick) = …above… + Σ sec of the pauses at or before tick`.
    - In a positive pause, the drums and click wait: the bar before it ends on time, and its own bar starts `sec` later (the time map holds the score just before that bar meanwhile).
    - A negative pause shortens the bar before it: that bar runs faster, from its start to the moved bar.
    - Stored by musical position, like anchors. A pause whose bar is gone is dropped. If one shortens its bar below 20 ms, the map "needs review".
    - Playback: a count-in keeps the sync's tempo, whatever pauses are near. A loop ends with its last bar's music, so the pause after it isn't looped.
    - Song Setup edits them on the drum lane: Cmd/Ctrl+drag (or Alt/Option+drag) at a bar adds one, a drag after one changes it. A clicked spot's "Add a pause before bar N" adds 0.5 s. The pause list types or removes them. Edits round to the millisecond.
- **Anchors mode:** anchors resolve to `(playedTick, timeSec + offsetSec)` pairs, and the map is piecewise linear between them.
  - Before the first anchor and after the last, extrapolate with the slope of the nearest segment.
  - With exactly one anchor, use `originalBpm` as the slope.
  - In the UI an anchor is shown as "bar N" (played bar number). The stored form stays a musical position, so it survives repeats and score edits.
  - With zero anchors, behave as fixed mode.
- **Validation:** after resolution, ticks and times must both be strictly increasing, with a minimum time gap of 20 ms. Editing tools clamp to keep it so. A loaded map that violates this is shown as "needs review", and the offending anchors are flagged, not deleted.
- **Default for a new recording:** fixed mode, `originalBpm` = the song's `tempo`, `firstDownbeatSec` = 0. The user then uses Tap Tempo and Set First Downbeat, or moves to anchors.

### 3.4 Practice settings

```ts
interface PracticeSettings {               // field names follow the repository plan §5.3
  schemaVersion: 1;
  playbackRate: number;                       // 0.5..1.5 presets (50/60/75/90/100/125/150%), fine 0.25..1.5; above 1 a recording is silent (drums and click only)
  source: 'recording' | 'score';
  barsPerRow: 4;                              // fixed at 4 in v1
  rowsPerPage: number | 'auto';               // 'auto' = fit the screen
  autoPageTurn: boolean;
  anticipationBeats: number;                  // turn the page this early (default 1)
  pageTurn: 'whole' | 'half';                 // 'half': the top half turns first (default 'whole'; added in Phase 4)
  highlightMode: 'measure' | 'beat' | 'note'; // default 'measure'
  viewMode: 'written' | 'unrolled';
  countIn: { bars: 0 | 1 | 2; eachLoop: boolean; style: 'click' | 'leadIn' };
  metronome: boolean;
  drums: boolean;                             // drum sample guide on/off (key D)
  loop: { enabled: boolean; range: LoopRange | null; gapSec: number /* 0, or 0.5..4 s */ };
  mixer: { song: number; drums: number; click: number };   // slider position 0..1 (UI shows %); gain = value²
  trainer: { enabled: boolean; startRate: number; step: number; everyPasses: number; targetRate: number } | null;  // Phase 6B; rates 0.5..1, step 0.01..0.2, everyPasses 1..10; null = never set (off)
  savedLoops: Array<{ id: string; name: string; range: LoopRange }>;
}
interface LoopRange { from: MeasureRef; to: MeasureRef }       // inclusive, in played order; UI shows bar numbers
interface MeasureRef { partId: string; pass: number; measure: number }
```

### 3.5 App settings (not part of projects)

```ts
interface AppSettings {
  schemaVersion: 1;
  audioOffsetMs: number;            // user latency calibration, added to heard time (e.g. Bluetooth)
  sampleFormat: 'auto' | 'ogg' | 'mp3';
  keyboard: Record<string, string>; // command → key
}
```

## 4. Resolving positions after a score change

When a project's score is replaced (for example, the teacher sends an updated arrangement):

1. **Same hash:** nothing to do.
2. **Different hash:** every anchor is resolved by `partId` + `pass` + `measure`.
   - If the part is missing, `playedIndexHint` is used if it is still in range.
   - If neither resolves, the anchor is marked *orphaned*: shown in a list, excluded from the map, and never silently deleted.
3. The sync map's `scoreHash` is updated only after the user confirms the review screen.

Loops and saved loops resolve the same way. A loop whose ends no longer resolve is disabled.

## 5. Local storage

**IndexedDB database `groove-mate`, version 2** (version 1 had every store but `sessions`; the upgrade only adds it). It never touches `groove-studio`: both apps may share the `<user>.github.io` origin.

| Store | keyPath | Indexes | Value |
|---|---|---|---|
| `projects` | `id` | `updatedAt` | `Project` |
| `recordings` | `id` | `projectId` | `Recording` |
| `audio` | `id` (= recording id) | — | `{ id, bytes: ArrayBuffer, type: string }` (the file's MIME type). Bytes, not a Blob: WebKit refuses Blobs in IndexedDB in private windows |
| `peaks` | `recordingId` | — | `{ recordingId, version: 1, samplesPerPeak: number[], levels: ArrayBuffer[] }` (min/max int8 pairs) |
| `syncMaps` | `id` | `projectId`, `recordingId` | `SyncMap` |
| `syncHistory` | `syncMapId` | — | `{ syncMapId, undo: SyncMap[], redo: SyncMap[] }` (capped at 100) |
| `settings` | `key` | — | `{ key: 'app', value: AppSettings }` |
| `sessions` | `id` | `projectId` | `PracticeSession`: `{ schemaVersion: 1, id, projectId, startedAt, endedAt, playedSec, slowestRate, fastestRate, withRecording }`, one per visit to a song's practice view in which it played 10 s or more (Phase 6C). Deleted with its song; not in `.groovemate` files |

**Upgrade rule:** `onupgradeneeded` only creates or migrates Groove Mate stores. Migrations of objects inside stores run lazily on read, then write back.

**localStorage:** only `grooveMate.lastProjectId`.

## 6. Portable project bundle (`.groovemate`)

A ZIP file (fflate, stored or deflated; audio entries stored without compression).

```
manifest.json
score/record.json                  the verbatim GSRecord
recordings/<recordingId>.json      Recording metadata (one per recording)
audio/<recordingId>.<ext>          original bytes — OPTIONAL (see "audio-less bundles")
sync/<syncMapId>.json              SyncMap
practice.json                      PracticeSettings — optional
project.json                       the Project's own fields — optional (added in Phase 5)
```

```ts
interface BundleManifest {
  format: 'groove-mate-project';
  formatVersion: 1;
  generator: { app: 'Groove Mate'; version: string };
  createdAt: string;                // ISO 8601
  title: string;
  attribution?: Attribution;
  score: { path: 'score/record.json'; kind: 'groove' | 'song'; scoreHash: string };
  recordings: Array<{
    id: string; metadataPath: string;
    audioPath?: string;             // absent ⇒ audio not included
    sha256: string; durationSec: number;
  }>;
  syncMaps: Array<{ id: string; recordingId: string; path: string }>;
  practicePath?: string;
  projectPath?: string;             // 'project.json'
}
```

`project.json` holds what the record and practice settings don't: `{ id, title, artist, arrangement, folder, favorite, lastPlayedAt, createdAt, updatedAt, activeRecordingId, attribution?, group? }`. `group` keeps a song's levels together in a backup; read only if `level` is 1, 2 or 3. Restored with new ids ("keep both"), the levels of one file get one new group id together. In a file each level has its own copy of the audio (when included), and a restore stores each level's audio on its own. A reader takes the fields of the right type and uses defaults for the rest.

**Audio-less bundles are the default** (decided 2026-12-13). Export leaves the recording out unless "Include audio" is ticked, for copyright reasons and file size. A teacher shares the arrangement, sync and practice settings. On import, a recording whose audio is already on this device (the same `sha256`, e.g. a song exported from this library) uses that audio. Otherwise Groove Mate asks the student for their copy of the audio:
- **Same `sha256`:** exact match, and sync is used as-is.
- **Otherwise,** if the duration is within ±0.5 s: probably the same master in another encoding. The sync is used, and the import screen says to check that bar 1 is in place in Setup. (As built: said on the import screen, not stored as a mark on the sync.)
- **Otherwise:** warn that the sync may not fit. The import is still allowed.
- **No copy picked:** the song is imported without that recording and its sync; importing the file again with the copy adds them.

**Reader rules:**
- Check the `PK` magic first; if the file is HTML, report "this is a web page, not a Groove Mate file".
- `format` must match. `formatVersion` must be ≤ supported, otherwise refuse with an "update Groove Mate" message.
- Every referenced path must exist. Paths may not be absolute and may not contain `..`.
- Maximum sizes: manifest 1 MB, JSON files 5 MB, audio 200 MB each.
- Unknown files and fields are ignored. (As built: not kept for re-export; an export writes what Groove Mate holds.)
- Validate `GSRecord` with the §2 rules, and each object with its schema. Parts that can't be read are left out with a warning, not the whole song: a sync map's anchors and pauses one by one, and each practice setting (nested ones field by field) gets its default.
- A backup's songs are song files; one that is a backup itself is refused.
- **Ids:** on import into a library that already has the project id, ask "replace / keep both". Keeping both regenerates Groove Mate ids. Each song is written in one transaction: a replaced song is replaced whole or left as it was (a full disk, say). An import that won't fit in what the browser allows is refused before anything is written. Groove Studio ids are never regenerated (apart from repeated part or block ids inside one song, renamed once on import, §2).

### 6.1 Library backup

A whole library is one `.groovemate` file too: a ZIP of song files, each stored as written above, so one song can be taken out of a backup and opened by itself.

```
manifest.json                      { format: 'groove-mate-library', formatVersion: 1, generator, createdAt,
                                     songs: Array<{ id, title, path }> }
songs/<nnn>-<projectId>.groovemate  one song file each (§6)
```

- **The audio is left out by default,** as in a song file: the MP3s are on the computer already, and with them a backup is as large as all of them together. "Include the recordings' audio" puts it in.
- **Restoring without audio:** "Pick audio files…" takes many files at once. Each goes to the recording with the same bytes (`sha256`), else to the one with the same file name if its length is within ±0.5 s (a close match). The rest keep their own "Pick your copy…" (§6).
- **Restore** reads every song file by the §6 rules. Songs whose id is already in the library get one choice for all: keep both (new Groove Mate ids) or replace.
- **Export to Groove Studio** (§2) is a separate file: every record, as a Groove Studio backup.

## 7. Examples

**Fixed-BPM sync for the RESEARCH.md §4.2 song** (80 BPM, recording starts 2.35 s before bar 1):
```json
{ "schemaVersion": 1, "id": "8f0c…", "projectId": "1b7e…", "recordingId": "c2d4…",
  "scoreHash": "sha256:5a1f…", "mode": "fixed", "originalBpm": 80.4, "firstDownbeatSec": 2.35, "offsetSec": 0,
  "anchors": [], "updatedAt": 1765600000000 }
```

**Anchors at the start of each part pass:**
```json
{ "schemaVersion": 1, "id": "8f0c…", "projectId": "1b7e…", "recordingId": "c2d4…",
  "scoreHash": "sha256:5a1f…", "mode": "anchors", "originalBpm": 80.4, "firstDownbeatSec": 2.35, "offsetSec": 0,
  "anchors": [
    { "id": "a1", "at": { "partId": "p-t4zzgj1oztwmo", "pass": 0, "measure": 0, "offsetQuarters": 0 }, "timeSec": 2.35, "origin": "tap" },
    { "id": "a2", "at": { "partId": "p-t4zzgj1oztwmo", "pass": 1, "measure": 0, "offsetQuarters": 0 }, "timeSec": 8.31, "origin": "tap" },
    { "id": "a3", "at": { "partId": "p-ltesxt1sg9zy1", "pass": 0, "measure": 0, "offsetQuarters": 0 }, "timeSec": 14.27, "origin": "drag" }
  ],
  "updatedAt": 1765600000000 }
```

## 8. Change policy

- Every format change updates this file, bumps the relevant version if old readers would misread it, adds a migration plus fixture, and adds a round-trip test.
- `tests/fixtures/formats/v1/` holds one example of every object. CI checks that the current reader loads all of them and that the writer's output matches.
