// SPDX-License-Identifier: GPL-2.0-only
/** Groove Mate's Project (DATA_FORMAT §3.1): a Groove Studio record plus Groove Mate's own data. */
import { parseGroove } from '../groove/grooveModel.ts';
import { newId, type GrooveRecord } from '../groove/library.ts';
import { normalizeSong } from '../groove/song.ts';

export const PROJECT_SCHEMA_VERSION = 1;

export type ScoreOrigin = 'groove-studio-backup' | 'groove-scribe-link' | 'bundle';

export interface ScoreSource {
  origin: ScoreOrigin;
  /** As Groove Studio restores it (DATA_FORMAT §2): never edited by Groove Mate. */
  record: GrooveRecord;
  /** "sha256:<hex>" of the canonical JSON of the normalized music, without ids. */
  scoreHash: string;
  importedAt: number;
}

export interface MeasureRef {
  partId: string;
  pass: number;
  measure: number;
}

export interface LoopRange {
  from: MeasureRef;
  to: MeasureRef;
}

export interface PracticeSettings {
  schemaVersion: 1;
  playbackRate: number;
  source: 'recording' | 'score';
  barsPerRow: 4;
  rowsPerPage: number | 'auto';
  autoPageTurn: boolean;
  anticipationBeats: number;
  /** Turn a whole page, or the top half first (PLAN Phase 4). */
  pageTurn: 'whole' | 'half';
  highlightMode: 'measure' | 'beat' | 'note';
  viewMode: 'written' | 'unrolled';
  countIn: { bars: 0 | 1 | 2; eachLoop: boolean; style: 'click' | 'leadIn' };
  metronome: boolean;
  drums: boolean;
  loop: { enabled: boolean; range: LoopRange | null; gapSec: number };
  mixer: { song: number; drums: number; click: number };
  trainer: {
    enabled: boolean;
    startRate: number;
    step: number;
    everyPasses: number;
    targetRate: number;
  } | null;
  savedLoops: { id: string; name: string; range: LoopRange }[];
}

export interface Attribution {
  arranger?: string;
  notes?: string;
  recording?: { artist?: string; title?: string; source?: string };
}

export interface Project {
  schemaVersion: 1;
  id: string;
  title: string;
  artist: string;
  arrangement: string;
  folder: string | null;
  favorite: boolean;
  lastPlayedAt: number | null;
  createdAt: number;
  updatedAt: number;
  score: ScoreSource;
  recordingIds: string[];
  activeRecordingId: string | null;
  practice: PracticeSettings;
  attribution?: Attribution;
  /**
   * Levels (Phase 6): versions of one song for different skill, each its own score and setup,
   * sharing the song's audio. Songs with the same group id are its levels 1–3; none: a song on
   * its own.
   */
  group?: SongGroup;
}

export type Level = 1 | 2 | 3;
export const LEVELS: readonly Level[] = [1, 2, 3];

export interface SongGroup {
  id: string;
  level: Level;
}

export function defaultPracticeSettings(): PracticeSettings {
  return {
    schemaVersion: 1,
    playbackRate: 1,
    source: 'score',
    barsPerRow: 4,
    rowsPerPage: 'auto',
    autoPageTurn: true,
    anticipationBeats: 1,
    pageTurn: 'whole',
    highlightMode: 'measure',
    viewMode: 'written',
    countIn: { bars: 1, eachLoop: false, style: 'click' },
    metronome: true,
    drums: true,
    loop: { enabled: false, range: null, gapSec: 0 },
    mixer: { song: 1, drums: 0.8, click: 0.8 },
    trainer: null,
    savedLoops: [],
  };
}

/** JSON with sorted keys and no whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * What the score hash covers: the normalized song without ids, or the groove as Groove Scribe
 * reads it (meter, grid, bars, tempo, swing, click, every lane). So a groove's title and the
 * order of its link's parameters don't change the hash.
 */
export function hashedMusic(record: GrooveRecord): unknown {
  if (record.kind !== 'song') {
    if (!record.query) return null;
    const gd = parseGroove(record.query);
    return {
      numBeats: gd.numBeats,
      noteValue: gd.noteValue,
      timeDivision: gd.timeDivision,
      numberOfMeasures: gd.numberOfMeasures,
      tempo: gd.tempo,
      swingPercent: gd.swingPercent,
      metronomeFrequency: gd.metronomeFrequency,
      lanes: [gd.sticking_array, gd.hh_array, gd.snare_array, gd.kick_array, ...gd.toms_array],
      crashes: gd.crashes_array ?? [],
    };
  }
  const song = normalizeSong(record.song);
  if (!song) return null;
  return {
    ...song,
    parts: song.parts.map((part) => ({
      label: part.label,
      repeat: part.repeat,
      blocks: part.blocks.map((block) => ({ query: block.query })),
    })),
  };
}

/** DATA_FORMAT §3.1 scoreHash: a re-import with new ids hashes the same. */
export async function scoreHash(record: GrooveRecord): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      'This page is not a secure context (https or localhost), so songs cannot be imported here. Open Groove Mate over https or on localhost.',
    );
  }
  return sha256(new TextEncoder().encode(canonicalJson(hashedMusic(record))));
}

/** "sha256:<hex>" of some bytes (needs a secure context: https or localhost). */
export async function sha256(bytes: BufferSource): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('This page is not a secure context (https or localhost).');
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `sha256:${[...digest].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** A new project for an imported record. */
export async function newProject(
  record: GrooveRecord,
  origin: ScoreOrigin,
  now = Date.now(),
  id: string = newId(),
): Promise<Project> {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id,
    title: record.name,
    artist: '',
    arrangement: '',
    folder: record.folder,
    favorite: false,
    lastPlayedAt: null,
    createdAt: now,
    updatedAt: now,
    score: { origin, record, scoreHash: await scoreHash(record), importedAt: now },
    recordingIds: [],
    activeRecordingId: null,
    practice: defaultPracticeSettings(),
  };
}
