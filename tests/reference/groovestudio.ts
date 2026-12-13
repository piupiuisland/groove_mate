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
