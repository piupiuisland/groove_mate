// SPDX-License-Identifier: GPL-2.0-only
// Groove Mate's import check (not a port). Groove Studio's own rules (song.ts,
// library.ts) silently drop, rescale or change what they can't use. This lists every
// such case by part and bar, so the user can fix the file (DATA_FORMAT.md §2):
//   error   — music is lost or would play wrongly (a dropped block, a lane of the
//             wrong length that Groove Studio rescales, a skipped record);
//   warning — the song plays, but not exactly as written (a missing lane gets a
//             default beat, an unknown character becomes a rest, ids repeat…).

import { IGNORED_TAB_CHARS, isKnownTabChar } from './noteArrays.ts';
import { parseGroove } from './grooveModel.ts';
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
} from './song.ts';

export type Severity = 'error' | 'warning';

export interface ImportProblem {
  severity: Severity;
  /** Where, for people: "Verse, bar 3", "Chorus, block 2", "Song". */
  where: string;
  message: string;
}

export interface RecordCheck {
  /** The record as Groove Studio imports it, or null if it skips it. */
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
  return (d.grooves as unknown[]).map((raw, i) => checkRecord(raw, i, now));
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
    problems.push(...checkSong(g.song).map((p) => ({ ...p, where: at(p.where) })));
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
    problems.push(
      ...checkQuery(record.query!, 'groove', 1).map((p) => ({ ...p, where: at(p.where) })),
    );
  }
  return { record, name, problems };
}

/** Everything Groove Studio's normalizeSong would drop or change in a song, by part and bar. */
export function checkSong(raw: unknown): ImportProblem[] {
  const problems: ImportProblem[] = [];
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
    }
  }
  if (problems.length) return problems;
  const tempo = Number(r.tempo);
  if (!tempo) {
    problems.push({ severity: 'warning', where: 'Song', message: 'no "tempo": 80 is used' });
  } else if (clampTempo(tempo) !== tempo) {
    problems.push({
      severity: 'warning',
      where: 'Song',
      message: `tempo ${tempo} is changed to ${clampTempo(tempo)} (whole numbers from 30 to 240)`,
    });
  }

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
      problems.push({
        severity: 'warning',
        where,
        message: `${kind} id "${id}" is used more than once`,
      });
    }
    ids[kind].add(id);
  };

  let kept = 0;
  (r.parts as unknown[]).forEach((rawPart, p) => {
    const part = (rawPart ?? {}) as Record<string, unknown>;
    const label = cleanLabel(part.label);
    const name = label || `Part ${p + 1}`;
    repeatedId('part', part.id, name);
    if (part.label !== undefined && label !== String(part.label ?? '')) {
      problems.push({
        severity: 'warning',
        where: name,
        message: `the name is shortened or cleaned to "${label}"`,
      });
    }
    if (part.repeat !== undefined && clampRepeat(part.repeat) !== part.repeat) {
      problems.push({
        severity: 'warning',
        where: name,
        message: `repeat ${String(part.repeat)} is changed to ${clampRepeat(part.repeat)} (1 to 8)`,
      });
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
        problems.push(...checkQuery(block.query as string, name, bar));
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
 * characters, and bars of the wrong length (which Groove Studio rescales silently).
 * `name` and `firstBar` place the messages ("Verse, bar 3").
 */
export function checkQuery(query: string, name: string, firstBar: number): ImportProblem[] {
  const problems: ImportProblem[] = [];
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
    const bars = text
      .split('|')
      .map((bar) => bar.replace(IGNORED_TAB_CHARS, ''))
      .filter(Boolean);
    if (bars.length !== measures) {
      const total = bars.join('').length;
      problems.push({
        severity: 'error',
        where: blockWhere,
        message: `${lane} has ${bars.length} bar${bars.length === 1 ? '' : 's'} (${total} steps), expected ${measures} of ${steps} steps`,
      });
      continue;
    }
    bars.forEach((bar, i) => {
      if (bar.length !== steps) {
        problems.push({
          severity: 'error',
          where: `${name}, bar ${firstBar + i}`,
          message: `${lane}: ${bar.length} steps, expected ${steps}`,
        });
      }
    });
  }
  return problems;
}
