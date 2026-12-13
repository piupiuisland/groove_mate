// SPDX-License-Identifier: GPL-2.0-only
// Ported from Groove Studio js/studio/library.js @ 7931695 (GPL v2, Groove Studio
// authors). Modified 2026-12-13 for Groove Mate: TypeScript; only the record format,
// backup import/export and link parsing (no library editing).

import { normalizeSong, type Song } from './song.ts';
import { parseGroove } from './grooveModel.ts';

export const SCHEMA_VERSION = 1;
export const BACKUP_KIND = 'groove-studio-backup';

/** A Groove Studio library record: a single groove or a song. */
export interface GrooveRecord {
  schemaVersion: number;
  id: string;
  /** Set for songs; grooves have no kind. */
  kind?: 'song';
  name: string;
  folder: string | null;
  /** Groove Scribe query (grooves). */
  query?: string;
  /** The song (songs). */
  song?: Song;
  /** Groove Studio practice settings, kept and not interpreted (grooves). */
  practice?: object;
  createdAt: number;
  updatedAt: number;
}

export interface GrooveStudioBackup {
  kind: typeof BACKUP_KIND;
  schemaVersion: number;
  exportedAt: string;
  grooves: GrooveRecord[];
}

/** A record id: a UUID, or (outside a secure context) "g-" and random words. */
export function newId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const words = globalThis.crypto.getRandomValues(new Uint32Array(3));
  return `g-${Array.from(words, (w) => w.toString(36)).join('-')}`;
}

export const cleanName = (name: unknown): string => String(name ?? '').trim() || 'Untitled groove';
export const cleanFolder = (folder: unknown): string | null => String(folder ?? '').trim() || null;

/**
 * The groove query in a pasted Groove Scribe / Groove Studio link (any host, or a bare
 * "?TimeSig=…"), without its #fragment; null if the text isn't a groove link.
 */
export function grooveQueryFromLink(text: unknown): string | null {
  const value = String(text ?? '').trim();
  const start = value.indexOf('?');
  if (start < 0) return null;
  let query = value.slice(start);
  const hash = query.indexOf('#');
  if (hash >= 0) query = query.slice(0, hash);
  return /[?&](TimeSig|H|S|K)=/i.test(query) ? query : null;
}

/** A new groove record; its name defaults to the groove's title. */
export function createRecord(
  query: string,
  {
    name,
    folder = null,
    now = Date.now(),
    id = newId(),
  }: { name?: string; folder?: string | null; now?: number; id?: string } = {},
): GrooveRecord {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    name: cleanName(name ?? parseGroove(query).title),
    folder: cleanFolder(folder),
    query,
    createdAt: now,
    updatedAt: now,
  };
}

export function makeBackup(records: GrooveRecord[], now = Date.now()): GrooveStudioBackup {
  return {
    kind: BACKUP_KIND,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    grooves: records.map((r) => ({ ...r })),
  };
}

/** Thrown for a file that isn't a usable backup; the message is for the user. */
export class BackupError extends Error {}

/**
 * Parse a backup file's text exactly as Groove Studio's import does: records without an
 * id, grooves without a usable link and songs with nothing usable left are skipped.
 * Throws BackupError with a user-readable message.
 */
export function parseBackup(text: string, now = Date.now()): GrooveRecord[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError('This file is not a Groove Studio backup (not valid JSON).');
  }
  const d = data as Partial<GrooveStudioBackup> | null;
  if (!d || d.kind !== BACKUP_KIND || !Array.isArray(d.grooves)) {
    throw new BackupError('This file is not a Groove Studio backup.');
  }
  if (typeof d.schemaVersion !== 'number' || d.schemaVersion > SCHEMA_VERSION) {
    throw new BackupError(
      'This backup was made by a newer version of Groove Studio. Update the app first.',
    );
  }
  const records: GrooveRecord[] = [];
  for (const g of d.grooves as unknown[]) {
    const record = restoredRecord(g, now);
    if (record) records.push(record);
  }
  return records;
}

/** One record from a backup as Groove Studio restores it, or null if it skips it. */
export function restoredRecord(raw: unknown, now = Date.now()): GrooveRecord | null {
  const g = raw as Partial<GrooveRecord> | null;
  if (!g || typeof g.id !== 'string' || !g.id) return null;
  return g.kind === 'song' ? restoredSong(g, now) : restoredGroove(g, now);
}

const restoredTimes = (g: Partial<GrooveRecord>, now: number) => ({
  createdAt: Number.isFinite(g.createdAt) ? (g.createdAt as number) : now,
  updatedAt: Number.isFinite(g.updatedAt) ? (g.updatedAt as number) : now,
});

function restoredGroove(g: Partial<GrooveRecord>, now: number): GrooveRecord | null {
  const query = typeof g.query === 'string' ? grooveQueryFromLink(g.query) : null;
  if (!query) return null;
  const record: GrooveRecord = {
    schemaVersion: SCHEMA_VERSION,
    id: g.id!,
    name: cleanName(g.name),
    folder: cleanFolder(g.folder),
    query,
    ...restoredTimes(g, now),
  };
  if (g.practice && typeof g.practice === 'object') record.practice = g.practice;
  return record;
}

function restoredSong(g: Partial<GrooveRecord>, now: number): GrooveRecord | null {
  const song = normalizeSong(g.song);
  if (!song) return null;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: g.id!,
    kind: 'song',
    name: cleanName(g.name),
    folder: cleanFolder(g.folder),
    song,
    ...restoredTimes(g, now),
  };
}
