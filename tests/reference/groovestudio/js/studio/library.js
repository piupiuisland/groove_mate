// My Grooves: the personal groove library (pure logic, no DOM or storage).
//
// A saved groove is a small versioned record whose musical content is the
// Groove Scribe query string ("?TimeSig=4/4&Div=8&…"). That string is lossless
// (articulations, toms, swing, metronome…), is exactly what the engine and the
// classic editor read, and doubles as the share link, so no second groove
// format has to be kept in sync.

import { parseGroove, grooveToQuery, bpmText } from './grooveModel.js';
import { newSong, normalizeSong, summarizeSong } from './song.js';

export const SCHEMA_VERSION = 1;
const BACKUP_KIND = 'groove-studio-backup';

export const NEW_GROOVE_QUERY =
  '?TimeSig=4/4&Div=8&Title=New%20groove&Tempo=80&Measures=1' +
  '&H=|--------|&S=|--------|&K=|--------|';

/**
 * @typedef {Object} GrooveRecord
 * @property {number} schemaVersion
 * @property {string} id
 * @property {string} name
 * @property {string|null} folder
 * @property {string} [query]      Groove Scribe query string, starting with "?" (grooves).
 * @property {'song'} [kind]       Set for songs; grooves have no kind.
 * @property {import('./song.js').Song} [song]  The song (songs only).
 * @property {number} createdAt    ms since epoch
 * @property {number} updatedAt    ms since epoch
 */

export function newId() {
  // randomUUID needs a secure context (https/localhost); getRandomValues doesn't.
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const words = globalThis.crypto.getRandomValues(new Uint32Array(3));
  return `g-${Array.from(words, (w) => w.toString(36)).join('-')}`;
}

function cleanName(name) {
  return String(name ?? '').trim() || 'Untitled groove';
}

function cleanFolder(folder) {
  const value = String(folder ?? '').trim();
  return value || null;
}

/** @returns {GrooveRecord} */
export function createRecord(query, { name, folder = null, now = Date.now(), id = newId() } = {}) {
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

export const isSong = (record) => record?.kind === 'song';

/** A new song record (see song.js). */
export function createSongRecord({
  name = 'New song',
  folder = null,
  now = Date.now(),
  id = newId(),
} = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id,
    kind: 'song',
    name: cleanName(name),
    folder: cleanFolder(folder),
    song: newSong(),
    createdAt: now,
    updatedAt: now,
  };
}

/** @returns {GrooveRecord} */
export function duplicateRecord(record, now = Date.now()) {
  const name = `${record.name} (copy)`;
  if (isSong(record)) {
    return {
      ...createSongRecord({ name, folder: record.folder, now }),
      song: structuredClone(record.song),
    };
  }
  return createRecord(record.query, { name, folder: record.folder, now });
}

/** Rename; the title inside the groove link follows, so shared links match. */
export function renameRecord(record, name, now = Date.now()) {
  if (isSong(record)) return { ...record, name: cleanName(name), updatedAt: now };
  const gd = parseGroove(record.query);
  gd.title = cleanName(name);
  return { ...record, name: gd.title, query: grooveToQuery(gd), updatedAt: now };
}

export function moveRecord(record, folder, now = Date.now()) {
  return { ...record, folder: cleanFolder(folder), updatedAt: now };
}

/** Short description for the list: "80 BPM · 2 measures · 4/4". */
export function summarize(record) {
  if (isSong(record)) return summarizeSong(record.song);
  const gd = parseGroove(record.query);
  const measures = `${gd.numberOfMeasures} measure${gd.numberOfMeasures === 1 ? '' : 's'}`;
  return `${bpmText(gd)} · ${measures} · ${gd.numBeats}/${gd.noteValue}`;
}

export const ALL = '\u0000all';
export const NO_FOLDER = '\u0000none';

/** Records matching a search and folder filter, most recently edited first. */
export function filterRecords(records, { search = '', folder = ALL } = {}) {
  const needle = search.trim().toLowerCase();
  return records
    .filter((r) => {
      if (folder === NO_FOLDER && r.folder) return false;
      if (folder !== ALL && folder !== NO_FOLDER && r.folder !== folder) return false;
      if (!needle) return true;
      return `${r.name} ${r.folder ?? ''}`.toLowerCase().includes(needle);
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Folders in use, alphabetically, with how many grooves each holds. */
export function folderCounts(records) {
  const counts = new Map();
  for (const r of records) if (r.folder) counts.set(r.folder, (counts.get(r.folder) || 0) + 1);
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The groove query in a pasted Groove Scribe link (any host, or a bare
 * "?TimeSig=…" string); null if the text isn't a groove link.
 */
export function grooveQueryFromLink(text) {
  const value = String(text ?? '').trim();
  const start = value.indexOf('?');
  if (start < 0) return null;
  let query = value.slice(start);
  const hash = query.indexOf('#');
  if (hash >= 0) query = query.slice(0, hash);
  return /[?&](TimeSig|H|S|K)=/i.test(query) ? query : null;
}

// ------------------------------------------------------------- backup/restore

export function makeBackup(records, now = Date.now()) {
  return {
    kind: BACKUP_KIND,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    grooves: records.map((r) => ({ ...r })),
  };
}

export function backupFileName(now = Date.now()) {
  return `groove-studio-backup-${new Date(now).toISOString().slice(0, 10)}.json`;
}

/**
 * Parse and validate a backup file's text. Throws an Error with a
 * user-readable message if it isn't a usable Groove Studio backup.
 * @returns {GrooveRecord[]}
 */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Groove Studio backup (not valid JSON).');
  }
  if (!data || data.kind !== BACKUP_KIND || !Array.isArray(data.grooves)) {
    throw new Error('This file is not a Groove Studio backup.');
  }
  if (typeof data.schemaVersion !== 'number' || data.schemaVersion > SCHEMA_VERSION) {
    throw new Error(
      'This backup was made by a newer version of Groove Studio. Update the app first.'
    );
  }
  const records = [];
  for (const g of data.grooves) {
    if (!g || typeof g.id !== 'string' || !g.id) continue;
    const record = g.kind === 'song' ? restoredSong(g) : restoredGroove(g);
    if (record) records.push(record);
  }
  return records;
}

const restoredTimes = (g, now = Date.now()) => ({
  createdAt: Number.isFinite(g.createdAt) ? g.createdAt : now,
  updatedAt: Number.isFinite(g.updatedAt) ? g.updatedAt : now,
});

// A groove from a backup, or null if its link isn't usable.
function restoredGroove(g) {
  const query = typeof g.query === 'string' ? grooveQueryFromLink(g.query) : null;
  if (!query) return null;
  const record = {
    schemaVersion: SCHEMA_VERSION,
    id: g.id,
    name: cleanName(g.name),
    folder: cleanFolder(g.folder),
    query,
    ...restoredTimes(g),
  };
  // Practice settings are validated when used (normalizePractice).
  if (g.practice && typeof g.practice === 'object') record.practice = g.practice;
  return record;
}

// A song from a backup, or null if nothing usable is left of it.
function restoredSong(g) {
  const song = normalizeSong(g.song);
  if (!song) return null;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: g.id,
    kind: 'song',
    name: cleanName(g.name),
    folder: cleanFolder(g.folder),
    song,
    ...restoredTimes(g),
  };
}

/**
 * Merge restored records into the library: new ids are added; an existing id
 * is replaced only by a newer copy, so restoring an old backup never
 * overwrites newer work. Nothing in the library is deleted.
 */
export function mergeBackup(existing, incoming) {
  const byId = new Map(existing.map((r) => [r.id, r]));
  const toPut = [];
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (const record of incoming) {
    const current = byId.get(record.id);
    if (!current) {
      added++;
      toPut.push(record);
    } else if (record.updatedAt > current.updatedAt) {
      updated++;
      toPut.push(record);
    } else {
      unchanged++;
    }
  }
  return { toPut, added, updated, unchanged };
}
