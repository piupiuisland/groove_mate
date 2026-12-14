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
    | 'divisionLabel'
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
    songAbc(
      abc: string,
      song: unknown,
      options?: { perLine?: number; continuous?: boolean },
    ): string;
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

/** A note-on or note-off as Groove Studio's MIDI writer emits it, in MIDI ticks (PPQ 128). */
export interface RefMidiNote {
  on: boolean;
  channel: number;
  note: number;
  /** Ticks since the start, from the unrounded delays. */
  time: number;
  velocity: number;
  /** Index of the measure (one writer call per measure), and the time it starts. */
  measure: number;
  measureStart: number;
}
interface MidiFileModule {
  create_MIDIURLFromGrooveData(gu: unknown, gd: unknown, type?: string): string;
  MIDI_from_HH_Snare_Kick_Arrays(gu: unknown, ...args: unknown[]): void;
}
const midiFile = (await import(
  new URL('./groovestudio/js/midiFile.js', import.meta.url).href
)) as MidiFileModule;

/**
 * Every note Groove Studio's player gets for a groove: its own create_MIDIURLFromGrooveData,
 * with a recorder for jsmidgen. Delays are summed unrounded, so triplet slots are 10.666.
 * The two blank notes (note 60) the writer adds for spacing are dropped, and their delays
 * are put back where the notes would be without them: the measure-start spacer adds 0, the
 * end-of-measure filler its full length.
 */
export function refMidiNotes(gd: unknown): RefMidiNote[] {
  const notes: RefMidiNote[] = [];
  let time = 0;
  let measure = -1;
  let measureStart = 0;
  class Track {
    events: unknown[] = [];
    setTempo() {
      this.events.push('tempo');
    }
    setInstrument() {
      this.events.push('instrument');
    }
    addNoteOn(channel: number, note: number, delay: number, velocity: number) {
      this.events.push('on');
      time += delay;
      notes.push({ on: true, channel, note, time, velocity, measure, measureStart });
    }
    addNoteOff(channel: number, note: number, delay: number) {
      this.events.push('off');
      if (note === 60 && channel === 9 && delay === 1) return; // leading spacer
      if (note === 60 && channel === 0) {
        // Trailing filler, written 1 short to make up for the spacer: in the original every
        // measure after the first is 1 tick short.
        time += delay + 1;
        return;
      }
      time += delay;
      notes.push({ on: false, channel, note, time, velocity: 0, measure, measureStart });
    }
  }
  const g = globalThis as { Midi?: unknown };
  g.Midi = {
    File: class {
      addTrack() {}
      toBytes() {
        return '';
      }
    },
    Track,
  };
  const gu = {
    metronomeSolo: false,
    getMetronomeOptionsOffsetClickStartRotation: () => '1',
    MIDI_from_HH_Snare_Kick_Arrays: (...args: unknown[]) => {
      measure++;
      measureStart = time;
      midiFile.MIDI_from_HH_Snare_Kick_Arrays(gu, ...args);
    },
  };
  midiFile.create_MIDIURLFromGrooveData(gu, gd);
  return notes;
}
