// SPDX-License-Identifier: GPL-2.0-only
// Groove Mate's import check (not a port). Groove Studio's own rules (song.ts,
// library.ts) silently drop or change what they can't use. This lists every such case
// by part and bar, so the user can fix the file (DATA_FORMAT.md §2):
//   error   — music is lost or would play wrongly (a dropped block, a lane with the
//             wrong number of steps, which Groove Studio reads shifted, cut short or
//             stretched, a skipped record);
//   warning — the song plays, but not exactly as written (a missing lane gets a
//             default beat, an unknown character becomes a rest, a value is changed…).
// Groove Mate's import also gives repeated part and block ids new ones (uniqueIds), so
// sync anchors ({partId, pass, measure}) always point at one place.

import { IGNORED_TAB_CHARS, isKnownTabChar } from './noteArrays.ts';
import type { GrooveData } from './grooveData.ts';
import { parseGroove } from './grooveModel.ts';
import { isTripletDivisionFromNotesPerMeasure } from './musicMath.ts';
import { roundedTriplets } from './triplets.ts';
import {
  BACKUP_KIND,
  BackupError,
  SCHEMA_VERSION,
  restoredRecord,
  type GrooveRecord,
} from './library.ts';
import {
  BLOCK_MEASURES,
  MAX_BLOCKS,
  blockRejection,
  clampRepeat,
  clampTempo,
  cleanLabel,
  type Song,
} from './song.ts';

export type Severity = 'error' | 'warning';

export interface ImportProblem {
  severity: Severity;
  /** Where, for people: "Verse, bar 3", "Chorus, block 2", "Song". */
  where: string;
  message: string;
}

export interface RecordCheck {
  /**
   * The record as Groove Mate imports it: as Groove Studio restores it, with repeated
   * part and block ids renamed. Null if it is skipped.
   */
  record: GrooveRecord | null;
  /** The record's name as written in the file (for the report). */
  name: string;
  problems: ImportProblem[];
}

const LANES = ['H', 'S', 'K', 'T1', 'T2', 'T3', 'T4', 'C1', 'C2', 'Stickings'];
const REQUIRED_LANES = ['H', 'S', 'K'];
const LANE_NAMES: Record<string, string> = {
  H: 'hi-hat/ride',
  S: 'snare',
  K: 'kick',
  T1: 'high tom',
  T2: 'mid tom',
  T3: 'low tom',
  T4: 'floor tom',
  C1: 'left crash',
  C2: 'right crash',
  Stickings: 'sticking',
};
const SONG_FIELDS = [
  'version',
  'numBeats',
  'noteValue',
  'division',
  'tempo',
  'metronome',
  'showTempo',
  'parts',
];
const PART_FIELDS = ['id', 'label', 'repeat', 'blocks'];
// What Groove Studio's restore keeps of a record (restoredRecord): a song keeps no practice.
const RECORD_FIELDS = ['schemaVersion', 'id', 'kind', 'name', 'folder', 'createdAt', 'updatedAt'];
const SONG_RECORD_FIELDS = [...RECORD_FIELDS, 'song'];
const GROOVE_RECORD_FIELDS = [...RECORD_FIELDS, 'query', 'practice'];
const BLOCK_FIELDS = ['id', 'query'];
const BLOCK_REJECTIONS = {
  'not-a-query': 'not a Groove Scribe query (it must start with "?")',
  unreadable: 'the query could not be read',
  'time-signature': "its time signature differs from the song's",
  grid: "its grid (Div) differs from the song's",
  measures: `it has more than ${BLOCK_MEASURES} measures`,
};

/**
 * Check a whole Song JSON / Groove Studio backup file. Throws BackupError (with a
 * user-readable message) if the file can't be used at all.
 */
export function checkBackupText(text: string, now = Date.now()): RecordCheck[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new BackupError(`This file is not valid JSON: ${(e as Error).message}`);
  }
  const d = data as { kind?: unknown; schemaVersion?: unknown; grooves?: unknown } | null;
  if (!d || d.kind !== BACKUP_KIND || !Array.isArray(d.grooves)) {
    throw new BackupError(
      'This file is not a Song JSON / Groove Studio backup ("kind": "groove-studio-backup" and a "grooves" list are needed).',
    );
  }
  if (typeof d.schemaVersion !== 'number' || d.schemaVersion > SCHEMA_VERSION) {
    throw new BackupError(
      'This file was made by a newer version of Groove Studio or Groove Mate. Update the app first.',
    );
  }
  const checks = (d.grooves as unknown[]).map((raw, i) => checkRecord(raw, i, now));
  const owner = new Map<string, string>();
  for (const check of checks) {
    const id = check.record?.id;
    if (!id) continue;
    const other = owner.get(id);
    if (other !== undefined) {
      check.problems.push({
        severity: 'warning',
        where: `${check.name}: record`,
        message: `its id "${id}" is also used by "${other}"; restoring the file in Groove Studio keeps only one of them`,
      });
    } else owner.set(id, check.name);
  }
  return checks;
}

/** `id`, or `id-2`, `id-3`… : the first not yet in `used` (which it is added to). */
function freshId(id: string, used: Set<string>): string {
  let fresh = id;
  for (let n = 2; used.has(fresh); n++) fresh = `${id}-${n}`;
  used.add(fresh);
  return fresh;
}

/**
 * Give repeated part ids and repeated block ids in a normalized song new ones
 * ("p-verse" → "p-verse-2"), in place. Returns how many were renamed.
 */
export function uniqueIds(song: Song): number {
  let renamed = 0;
  const allParts = new Set(song.parts.map((p) => p.id));
  const allBlocks = new Set(song.parts.flatMap((p) => p.blocks.map((b) => b.id)));
  const parts = new Set<string>();
  const blocks = new Set<string>();
  for (const part of song.parts) {
    if (parts.has(part.id)) {
      part.id = freshId(part.id, allParts);
      renamed++;
    }
    parts.add(part.id);
    for (const block of part.blocks) {
      if (blocks.has(block.id)) {
        block.id = freshId(block.id, allBlocks);
        renamed++;
      }
      blocks.add(block.id);
    }
  }
  return renamed;
}

function checkRecord(raw: unknown, index: number, now: number): RecordCheck {
  const g = (raw ?? {}) as Partial<GrooveRecord>;
  const name = typeof g.name === 'string' && g.name.trim() ? g.name.trim() : `Item ${index + 1}`;
  const record = restoredRecord(raw, now);
  const problems: ImportProblem[] = [];
  const at = (where: string) => `${name}: ${where}`;
  if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !g.id) {
    problems.push({
      severity: 'error',
      where: at('record'),
      message: 'it has no "id", so it is skipped',
    });
  } else if (g.kind === 'song') {
    problems.push(...unknownRecordFields(g, SONG_RECORD_FIELDS, at('record')));
    problems.push(...checkSong(g.song).map((p) => ({ ...p, where: at(p.where) })));
    if (record?.song) uniqueIds(record.song);
    if (!record) {
      problems.push({
        severity: 'error',
        where: at('Song'),
        message: 'nothing usable is left, so it is skipped',
      });
    }
  } else if (typeof g.query !== 'string' || !record) {
    problems.push({
      severity: 'error',
      where: at('groove'),
      message: 'its "query" is not a Groove Scribe link, so it is skipped',
    });
  } else {
    problems.push(...unknownRecordFields(g, GROOVE_RECORD_FIELDS, at('record')));
    problems.push(
      ...checkQuery(record.query!, 'groove', 1).map((p) => ({ ...p, where: at(p.where) })),
    );
  }
  return { record, name, problems };
}

function unknownRecordFields(record: object, known: string[], where: string): ImportProblem[] {
  return Object.keys(record)
    .filter((key) => !known.includes(key))
    .map((key) => ({
      severity: 'warning',
      where,
      message: `"${key}" is not a Groove Studio record field and is left out`,
    }));
}

/** Everything Groove Studio's normalizeSong would drop or change in a song, by part and bar. */
export function checkSong(raw: unknown): ImportProblem[] {
  const problems: ImportProblem[] = [];
  const warn = (where: string, message: string) =>
    problems.push({ severity: 'warning', where, message });
  const unknownFields = (obj: Record<string, unknown>, known: string[], where: string) => {
    for (const key of Object.keys(obj).filter((k) => !known.includes(k))) {
      warn(where, `"${key}" is not part of the Song JSON format and is left out`);
    }
  };
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.parts)) {
    return [{ severity: 'error', where: 'Song', message: 'it has no "parts" list' }];
  }
  const meter = {
    numBeats: Number(r.numBeats),
    noteValue: Number(r.noteValue),
    division: Number(r.division),
  };
  for (const [key, value] of Object.entries(meter)) {
    if (!Number.isInteger(value) || value <= 0) {
      problems.push({
        severity: 'error',
        where: 'Song',
        message: `"${key}" must be a positive whole number`,
      });
    } else if (typeof r[key] !== 'number') {
      warn('Song', `"${key}" should be a number, not ${JSON.stringify(r[key])}; ${value} is used`);
    }
  }
  if (problems.some((p) => p.severity === 'error')) return problems;
  const tempo = Number(r.tempo);
  if (!tempo) {
    warn('Song', 'no usable "tempo": 80 is used');
  } else if (clampTempo(tempo) !== tempo) {
    warn(
      'Song',
      `tempo ${tempo} is changed to ${clampTempo(tempo)} (whole numbers from 30 to 240)`,
    );
  } else if (typeof r.tempo !== 'number') {
    warn('Song', `"tempo" should be a number, not ${JSON.stringify(r.tempo)}; ${tempo} is used`);
  }
  // What the song plays at (Groove Studio's normalizeSong); a block's Tempo= is ignored.
  const songTempo = clampTempo(tempo || 80);
  if (r.metronome !== undefined && typeof r.metronome !== 'boolean') {
    warn(
      'Song',
      `"metronome" must be true or false, not ${JSON.stringify(r.metronome)}; off is used`,
    );
  }
  if (r.showTempo !== undefined && typeof r.showTempo !== 'boolean') {
    const used = r.showTempo !== false ? 'shown' : 'hidden';
    warn(
      'Song',
      `"showTempo" must be true or false, not ${JSON.stringify(r.showTempo)}; the tempo is ${used}`,
    );
  }
  unknownFields(r, SONG_FIELDS, 'Song');

  const ids = { part: new Set<string>(), block: new Set<string>() };
  const repeatedId = (kind: 'part' | 'block', id: unknown, where: string) => {
    if (typeof id !== 'string' || !id) {
      problems.push({
        severity: 'warning',
        where,
        message: `no ${kind} "id": a random one is made, so sync points can't refer to it reliably`,
      });
      return;
    }
    if (ids[kind].has(id)) {
      warn(where, `${kind} id "${id}" is used more than once; Groove Mate gives this one a new id`);
    }
    ids[kind].add(id);
  };

  let kept = 0;
  (r.parts as unknown[]).forEach((rawPart, p) => {
    const isObject = rawPart !== null && typeof rawPart === 'object';
    const part = (isObject ? rawPart : {}) as Record<string, unknown>;
    const label = cleanLabel(part.label);
    const name = label || `Part ${p + 1}`;
    if (!isObject) {
      warn(name, 'it is not a part ({"id", "label", "repeat", "blocks"}), so it is left out');
      return;
    }
    repeatedId('part', part.id, name);
    unknownFields(part, PART_FIELDS, name);
    if (part.label !== undefined && (typeof part.label !== 'string' || label !== part.label)) {
      warn(name, `the name ${JSON.stringify(part.label)} is changed to "${label}"`);
    }
    if (
      part.repeat !== undefined &&
      (typeof part.repeat !== 'number' || clampRepeat(part.repeat) !== part.repeat)
    ) {
      warn(
        name,
        `repeat ${JSON.stringify(part.repeat)} must be a whole number from 1 to 8; ${clampRepeat(part.repeat)} is used`,
      );
    }
    const blocks = Array.isArray(part.blocks) ? (part.blocks as unknown[]) : [];
    if (!blocks.length) {
      problems.push({
        severity: 'warning',
        where: name,
        message: 'it has no blocks, so it is left out',
      });
      return;
    }
    let bar = 1;
    let keptHere = 0;
    blocks.forEach((rawBlock, b) => {
      const block = (rawBlock ?? {}) as Record<string, unknown>;
      const measures = measuresIfReadable(block.query);
      const where =
        measures === 1 ? `${name}, bar ${bar}` : `${name}, bars ${bar}–${bar + measures - 1}`;
      repeatedId('block', block.id, where);
      if (rawBlock !== null && typeof rawBlock === 'object')
        unknownFields(block, BLOCK_FIELDS, where);
      const rejection = blockRejection(rawBlock, meter);
      if (rejection) {
        problems.push({
          severity: 'error',
          where,
          message: `block ${b + 1} is left out: ${BLOCK_REJECTIONS[rejection]}`,
        });
      } else if (kept >= MAX_BLOCKS) {
        problems.push({
          severity: 'error',
          where,
          message: `block ${b + 1} is left out: a song holds at most ${MAX_BLOCKS} blocks`,
        });
      } else {
        kept++;
        keptHere++;
        problems.push(...checkQuery(block.query as string, name, bar, songTempo));
      }
      bar += measures;
    });
    if (!keptHere) {
      problems.push({
        severity: 'warning',
        where: name,
        message: 'no usable block is left, so the part is left out',
      });
    }
  });
  return problems;
}

function measuresIfReadable(query: unknown): number {
  if (typeof query !== 'string') return 1;
  try {
    return parseGroove(query).numberOfMeasures;
  } catch {
    return 1;
  }
}

/**
 * Lane problems in one query: missing H/S/K lanes, lanes given twice, unknown
 * characters, and lanes with the wrong number of steps (which Groove Studio reads
 * shifted, cut short or stretched, without saying so).
 * `name` and `firstBar` place the messages ("Verse, bar 3").
 */
/**
 * The problems of one groove query. `tempo` is the song's tempo for a song block (the
 * block's own Tempo= doesn't play there); a groove record plays at its own.
 */
export function checkQuery(
  query: string,
  name: string,
  firstBar: number,
  tempo?: number,
): ImportProblem[] {
  const problems: ImportProblem[] = [];
  const warn = (where: string, message: string) =>
    problems.push({ severity: 'warning', where, message });
  let gd;
  try {
    gd = parseGroove(query);
  } catch {
    return [{ severity: 'error', where: name, message: 'the query could not be read' }];
  }
  const steps = gd.notesPerMeasure;
  const measures = gd.numberOfMeasures;
  const blockWhere =
    measures === 1
      ? `${name}, bar ${firstBar}`
      : `${name}, bars ${firstBar}–${firstBar + measures - 1}`;

  const seen = new Map<string, string>();
  for (const pair of query.replace(/^\?/, '').split('&')) {
    const eq = pair.indexOf('=');
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const lane = LANES.find((l) => l.toLowerCase() === key.toLowerCase());
    if (!lane) continue;
    if (seen.has(lane)) {
      problems.push({
        severity: 'warning',
        where: blockWhere,
        message: `the ${LANE_NAMES[lane]} lane (${lane}) is given twice; the first is used`,
      });
      continue;
    }
    seen.set(lane, eq < 0 ? '' : pair.slice(eq + 1));
  }
  for (const lane of REQUIRED_LANES) {
    if (!seen.get(lane)) {
      problems.push({
        severity: 'warning',
        where: blockWhere,
        message: `no ${LANE_NAMES[lane]} lane (${lane}): Groove Scribe plays its default ${LANE_NAMES[lane]} pattern there, not silence`,
      });
    }
  }
  for (const [lane, value] of seen) {
    if (!value) continue;
    let text: string;
    try {
      text = decodeURIComponent(value);
    } catch {
      problems.push({
        severity: 'error',
        where: blockWhere,
        message: `the ${lane} lane could not be read`,
      });
      continue;
    }
    const unknown = [...new Set(text.replace(IGNORED_TAB_CHARS, ''))].filter(
      (c) => !isKnownTabChar(lane, c),
    );
    if (unknown.length) {
      problems.push({
        severity: 'warning',
        where: blockWhere,
        message:
          unknown.length === 1
            ? `${lane}: "${unknown[0]}" is not a ${LANE_NAMES[lane]} note; it plays as a rest`
            : `${lane}: ${unknown.map((c) => `"${c}"`).join(', ')} are not ${LANE_NAMES[lane]} notes; they play as rests`,
      });
    }
    // Groove Scribe reads a lane as one string: bar lines are ignored, and only a lane
    // 2× too long or short is stretched or squeezed to fit (noteArraysFromUrlData).
    const bars = text
      .split('|')
      .map((bar) => bar.replace(IGNORED_TAB_CHARS, ''))
      .filter(Boolean);
    const total = bars.join('').length;
    const expected = steps * measures;
    const barsRight = bars.length === measures && bars.every((bar) => bar.length === steps);
    if (total === expected) {
      if (!barsRight) {
        warn(
          blockWhere,
          `${lane}: the bar lines don't match the steps (${bars.map((bar) => bar.length).join(' + ')}); Groove Scribe ignores them and plays the ${expected} steps in order, ${steps} per bar`,
        );
      }
      continue;
    }
    const wrong =
      bars.length === measures ? bars.flatMap((bar, i) => (bar.length === steps ? [] : [i])) : [];
    // Bar lines are ignored: a wrong bar before the last moves every note after it.
    const early = wrong.find((i) => i < measures - 1);
    const effect = laneEffect(total, expected, early === undefined ? undefined : firstBar + early);
    if (wrong.length === 1) {
      const i = wrong[0]!;
      problems.push({
        severity: 'error',
        where: `${name}, bar ${firstBar + i}`,
        message: `${lane}: ${bars[i]!.length} steps, expected ${steps}; ${effect}`,
      });
      continue;
    }
    const found =
      bars.length === measures
        ? wrong.map((i) => `bar ${firstBar + i} has ${bars[i]!.length} steps`).join(', ') +
          `, expected ${steps} each`
        : `${total} steps in ${bars.length} bar${bars.length === 1 ? '' : 's'}, expected ${measures} × ${steps}`;
    problems.push({
      severity: 'error',
      where: blockWhere,
      message: `${lane}: ${found}; ${effect}`,
    });
  }
  problems.push(...rhythmWarnings(gd, name, firstBar, tempo ?? gd.tempo));
  return problems;
}

/**
 * Rhythms that play, but not as meant (docs/plans/tuplets.md, PR 1):
 * - triplets approximated on the 1/32 grid (they play up to 25 ms off at 100 BPM and print
 *   as dotted notes); exact triplets need `division: 48`;
 * - swing on a triplet grid, which bends the triplets.
 */
export function rhythmWarnings(
  gd: GrooveData,
  name: string,
  firstBar: number,
  tempo = gd.tempo,
): ImportProblem[] {
  const problems: ImportProblem[] = [];
  const triplets = isTripletDivisionFromNotesPerMeasure(
    gd.notesPerMeasure,
    gd.numBeats,
    gd.noteValue,
  );
  if (gd.swingPercent > 0 && triplets) {
    problems.push({
      severity: 'warning',
      where: `${name}, bar${gd.numberOfMeasures === 1 ? '' : 's'} ${firstBar}${gd.numberOfMeasures === 1 ? '' : `–${firstBar + gd.numberOfMeasures - 1}`}`,
      message:
        `Swing=${gd.swingPercent} on a triplet grid delays every other grid step by ` +
        `${gd.swingPercent}% of a step, which bends the triplets (Groove Studio's groove ` +
        'editor plays it straight, its song player swung); leave Swing out, or write the feel ' +
        'into the notes',
    });
  }
  // Only the 1/32 grid in x/4 can hold these roundings: on the 1/16 grid every position is
  // even in 32nds, and compound meters count dotted quarters.
  if (gd.timeDivision !== 32 || gd.noteValue !== 4 || gd.notesPerMeasure !== 8 * gd.numBeats) {
    return problems;
  }
  const lanes = [
    gd.hh_array,
    gd.snare_array,
    gd.kick_array,
    ...gd.toms_array,
    ...(gd.crashes_array ?? []),
  ];
  const steps = gd.notesPerMeasure;
  // A third of a 32nd: 1/24 of a beat (25 ms at 100 BPM).
  const offMs = Math.round(60_000 / tempo / 24);
  for (let m = 0; m < gd.numberOfMeasures; m++) {
    const onsets = (lane: readonly unknown[]) => {
      const found: number[] = [];
      for (let i = 0; i < steps; i++) if (lane[m * steps + i]) found.push(i);
      return found;
    };
    // Sticking letters make no figures, but one on an odd 32nd is a real 32nd (regrid.ts).
    const figures = roundedTriplets(lanes.map(onsets), gd.numBeats, [onsets(gd.sticking_array)]);
    const where = `${name}, bar ${firstBar + m}`;
    const said = new Set<string>();
    for (const { beat, quarter } of figures) {
      const key = `${quarter}${beat}`;
      if (said.has(key)) continue;
      said.add(key);
      problems.push({
        severity: 'warning',
        where,
        message: quarter
          ? `beats ${beat + 1}–${beat + 2} look like a quarter-note triplet written on the 1/32 grid; it plays up to ${offMs} ms off. Use "division": 48 for exact triplets`
          : `beat ${beat + 1} looks like an 8th-note triplet written on the 1/32 grid; it plays up to ${offMs} ms off. Use "division": 48 for exact triplets`,
      });
    }
  }
  return problems;
}

/** What Groove Scribe does with a lane of `total` steps where `expected` are needed. */
function laneEffect(total: number, expected: number, shiftsAfterBar?: number): string {
  if (total >= expected * 2) return 'Groove Scribe squeezes it to fit, so the rhythm changes';
  if (total * 2 <= expected) return 'Groove Scribe stretches it to fit, so the rhythm changes';
  const n = Math.abs(total - expected);
  const end =
    total < expected
      ? n === 1
        ? 'the last step plays as a rest'
        : `the last ${n} steps play as rests`
      : n === 1
        ? 'the last step is cut off'
        : `the last ${n} steps are cut off`;
  if (shiftsAfterBar === undefined) return end;
  const move = total < expected ? 'earlier' : 'later';
  return `Groove Scribe ignores bar lines, so the notes after bar ${shiftsAfterBar} move ${move} and ${end}`;
}
