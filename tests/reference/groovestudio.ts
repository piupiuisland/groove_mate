// SPDX-License-Identifier: GPL-2.0-only
// Loads the pinned Groove Studio modules (tests/reference/groovestudio/js) in Node.
// They are untyped JS, so only the functions the tests use are typed here.

export interface GSBlock {
  id: string;
  query: string;
}
export interface GSPart {
  id: string;
  label: string;
  repeat: number;
  blocks: GSBlock[];
}
export interface GSSong {
  version: number;
  numBeats: number;
  noteValue: number;
  division: number;
  tempo: number;
  metronome: boolean;
  showTempo: boolean;
  parts: GSPart[];
}
export interface GSRecord {
  schemaVersion: number;
  id: string;
  kind?: 'song';
  name: string;
  folder: string | null;
  song?: GSSong;
  query?: string;
  createdAt: number;
  updatedAt: number;
}
export interface GrooveData {
  numBeats: number;
  noteValue: number;
  timeDivision: number;
  numberOfMeasures: number;
  notesPerMeasure: number;
  title: string;
}

interface Library {
  parseBackup(text: string): GSRecord[];
  makeBackup(records: GSRecord[], now?: number): unknown;
  createSongRecord(options?: { name?: string; now?: number; id?: string }): GSRecord;
  createRecord(query: string, options?: { name?: string; now?: number; id?: string }): GSRecord;
}
interface GrooveModel {
  parseGroove(query: string): GrooveData;
  grooveToQuery(gd: GrooveData): string;
}
interface SongModule {
  normalizeSong(raw: unknown): GSSong | null;
}

// getUrlStringFromGrooveData reads window.location; queries are cut at '?' afterwards.
const g = globalThis as { window?: unknown };
g.window ??= { location: { protocol: 'http:', host: 'localhost', pathname: '/' } };

const base = new URL('./groovestudio/js/studio/', import.meta.url).href;
const load = <T>(file: string) => import(base + file) as Promise<T>;

export const library = await load<Library>('library.js');
export const grooveModel = await load<GrooveModel>('grooveModel.js');
export const songModule = await load<SongModule>('song.js');

// Typed with the port's own signatures: the golden tests call both with the same inputs.
type GrooveModelPort = typeof import('../../src/core/groove/grooveModel.ts');
type SongPort = typeof import('../../src/core/groove/song.ts');
type LibraryPort = typeof import('../../src/core/groove/library.ts');

export const ref = {
  grooveModel: grooveModel as unknown as Pick<
    GrooveModelPort,
    | 'parseGroove'
    | 'hasTomNotes'
    | 'isCompoundMeter'
    | 'beatQuarters'
    | 'mainBeats'
    | 'beamBeats'
    | 'grooveBpm'
    | 'setTempo'
    | 'concatGrooves'
    | 'totalNotes'
  >,
  song: songModule as unknown as Pick<
    SongPort,
    | 'normalizeSong'
    | 'blockGroove'
    | 'songLength'
    | 'songBpmText'
    | 'measureIndexOf'
    | 'writtenGroove'
    | 'playedGroove'
    | 'partGroove'
    | 'sheetLines'
    | 'partMeasures'
  > & {
    songAbc(abc: string, song: unknown, options?: { perLine?: number }): string;
    playheadAt(
      song: unknown,
      position: number,
    ): { part: number; pass: number; block: number; measure: number };
  },
  library: library as unknown as Pick<
    LibraryPort,
    'grooveQueryFromLink' | 'makeBackup' | 'createRecord'
  > & {
    parseBackup(text: string): import('../../src/core/groove/library.ts').GrooveRecord[];
  },
};

type AbcPort = typeof import('../../src/core/notation/abc.ts');
interface AbcNotation {
  createABCFromGrooveData(gu: unknown, gd: unknown, width: number, options?: object): string;
  get_top_ABC_BoilerPlate(gu: unknown, ...args: unknown[]): string;
  create_ABC_from_snare_HH_kick_arrays(gu: unknown, ...args: unknown[]): string;
}
const abcNotation = (await import(
  new URL('./groovestudio/js/abcNotation.js', import.meta.url).href
)) as AbcNotation;

/** Groove Studio's createABCFromGrooveData, with a stand-in for its GrooveUtils instance. */
export const refGrooveAbc: AbcPort['grooveAbc'] = (gd, width, options = {}) => {
  const gu = {
    grooveUtilsUniqueIndex: options.svgIndex ?? 1,
    note_mapping_array: null as unknown,
    get_top_ABC_BoilerPlate: (...args: unknown[]) =>
      abcNotation.get_top_ABC_BoilerPlate(gu, ...args),
    create_ABC_from_snare_HH_kick_arrays: (...args: unknown[]) =>
      abcNotation.create_ABC_from_snare_HH_kick_arrays(gu, ...args),
  };
  return abcNotation.createABCFromGrooveData(gu, gd, width, options);
};
