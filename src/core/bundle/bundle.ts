// SPDX-License-Identifier: GPL-2.0-only
/**
 * `.groovemate` files (DATA_FORMAT §6): one song as a ZIP (the Groove Studio record, its
 * recordings' metadata and sync maps, practice settings, and the audio when it is included),
 * or a whole-library backup: a ZIP of song files (§6.1).
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped, type Zippable } from 'fflate';
import { BACKUP_KIND, SCHEMA_VERSION } from '../groove/library.ts';
import { checkBackupText, type ImportProblem, type RecordCheck } from '../groove/validate.ts';
import type { Attribution, PracticeSettings, Project } from '../storage/project.ts';
import type { Recording } from '../storage/recordings.ts';
import type { SyncMap } from '../sync/syncMap.ts';
import { ImportError } from './import.ts';

declare const __APP_VERSION__: string;

export const SONG_FORMAT = 'groove-mate-project';
export const LIBRARY_FORMAT = 'groove-mate-library';
export const FORMAT_VERSION = 1;
export const EXTENSION = '.groovemate';

const MB = 1024 * 1024;
/** Reader limits (DATA_FORMAT §6). */
export const LIMITS = { manifest: 1 * MB, json: 5 * MB, audio: 200 * MB };

interface Generator {
  app: 'Groove Mate';
  version: string;
}

export interface SongManifest {
  format: typeof SONG_FORMAT;
  formatVersion: number;
  generator: Generator;
  createdAt: string;
  title: string;
  attribution?: Attribution;
  score: { path: 'score/record.json'; kind: 'groove' | 'song'; scoreHash: string };
  recordings: {
    id: string;
    metadataPath: string;
    audioPath?: string;
    sha256: string;
    durationSec: number;
  }[];
  syncMaps: { id: string; recordingId: string; path: string }[];
  practicePath?: string;
  /** Groove Mate's own fields of the song (§6: `project.json`). */
  projectPath?: string;
}

export interface LibraryManifest {
  format: typeof LIBRARY_FORMAT;
  formatVersion: number;
  generator: Generator;
  createdAt: string;
  songs: { id: string; title: string; path: string }[];
}

/** The song fields kept in `project.json`: what the record and practice settings don't hold. */
export type ProjectInfo = Pick<
  Project,
  | 'id'
  | 'title'
  | 'artist'
  | 'arrangement'
  | 'folder'
  | 'favorite'
  | 'lastPlayedAt'
  | 'createdAt'
  | 'updatedAt'
  | 'activeRecordingId'
  | 'attribution'
>;

/** A song as stored: the project, and each recording with its sync map and audio. */
export interface SongData {
  project: Project;
  recordings: {
    recording: Recording;
    sync?: SyncMap | undefined;
    audio?: ArrayBuffer | undefined;
  }[];
}

/** A song read from a file, for the import screen. */
export interface ReadSong {
  title: string;
  /** The score, checked as a Song JSON record is (null record: it can't be imported). */
  check: RecordCheck;
  info: Partial<ProjectInfo>;
  practice: Partial<PracticeSettings> | null;
  recordings: ReadRecording[];
  /** Parts of the file that were left out, for the report. */
  problems: ImportProblem[];
}

export interface ReadRecording {
  recording: Recording;
  sync: SyncMap | null;
  /** The audio, when the file includes it. */
  audio: Uint8Array | null;
}

export type ReadFile = { kind: 'song'; song: ReadSong } | { kind: 'library'; songs: ReadSong[] };

// ---------------------------------------------------------------------------- writing

const generator = (): Generator => ({
  app: 'Groove Mate',
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
});

const json = (value: unknown) => strToU8(`${JSON.stringify(value, null, 2)}\n`);

/** A file name's extension for a recording: from its name, else its type. */
function audioExtension(recording: Recording): string {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(recording.name)?.[1];
  if (fromName) return fromName.toLowerCase();
  return recording.mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
}

/** One song as a `.groovemate` file. The audio only with `includeAudio` (§6: off by default). */
export function writeSong(
  data: SongData,
  { includeAudio = false, now = Date.now() } = {},
): Uint8Array<ArrayBuffer> {
  const { project } = data;
  const files: Zippable = {};
  const manifest: SongManifest = {
    format: SONG_FORMAT,
    formatVersion: FORMAT_VERSION,
    generator: generator(),
    createdAt: new Date(now).toISOString(),
    title: project.title,
    ...(project.attribution && { attribution: project.attribution }),
    score: {
      path: 'score/record.json',
      kind: project.score.record.kind === 'song' ? 'song' : 'groove',
      scoreHash: project.score.scoreHash,
    },
    recordings: [],
    syncMaps: [],
    practicePath: 'practice.json',
    projectPath: 'project.json',
  };
  files['score/record.json'] = json(project.score.record);
  files['practice.json'] = json(project.practice);
  const info: ProjectInfo = {
    id: project.id,
    title: project.title,
    artist: project.artist,
    arrangement: project.arrangement,
    folder: project.folder,
    favorite: project.favorite,
    lastPlayedAt: project.lastPlayedAt,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    activeRecordingId: project.activeRecordingId,
    ...(project.attribution && { attribution: project.attribution }),
  };
  files['project.json'] = json(info);
  for (const { recording, sync, audio } of data.recordings) {
    const entry: SongManifest['recordings'][number] = {
      id: recording.id,
      metadataPath: `recordings/${recording.id}.json`,
      sha256: recording.sha256,
      durationSec: recording.durationSec,
    };
    files[entry.metadataPath] = json(recording);
    if (includeAudio && audio) {
      entry.audioPath = `audio/${recording.id}.${audioExtension(recording)}`;
      // Stored, not deflated: audio is compressed already.
      files[entry.audioPath] = [new Uint8Array(audio), { level: 0 }];
    }
    manifest.recordings.push(entry);
    if (sync) {
      const path = `sync/${sync.id}.json`;
      files[path] = json(sync);
      manifest.syncMaps.push({ id: sync.id, recordingId: recording.id, path });
    }
  }
  files['manifest.json'] = json(manifest);
  return zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>;
}

/** A file name for a song or backup: the title without characters file systems refuse. */
export function fileName(title: string, extension = EXTENSION): string {
  const clean = title
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `${clean || 'Untitled'}${extension}`;
}

/** Every song as one backup file: a song file each, stored inside (§6.1). */
export function writeLibrary(
  songs: SongData[],
  { includeAudio = false, now = Date.now() } = {},
): Uint8Array<ArrayBuffer> {
  const files: Zippable = {};
  const manifest: LibraryManifest = {
    format: LIBRARY_FORMAT,
    formatVersion: FORMAT_VERSION,
    generator: generator(),
    createdAt: new Date(now).toISOString(),
    songs: [],
  };
  songs.forEach((song, i) => {
    const path = `songs/${String(i + 1).padStart(3, '0')}-${song.project.id}${EXTENSION}`;
    files[path] = [writeSong(song, { includeAudio, now }), { level: 0 }];
    manifest.songs.push({ id: song.project.id, title: song.project.title, path });
  });
  files['manifest.json'] = json(manifest);
  return zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>;
}

// ---------------------------------------------------------------------------- reading

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** A path inside the file: relative, without `..`, `\` or a drive (§6 reader rules). */
function safePath(path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.length > 300) return false;
  if (path.startsWith('/') || path.includes('\\') || /^[a-z]:/i.test(path)) return false;
  return !path.split('/').some((part) => part === '..' || part === '.' || part === '');
}

/** Unzip the entries `wanted` says, refusing any over its size limit. */
function unzip(bytes: Uint8Array, wanted: (name: string) => number | null): Unzipped {
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        const limit = wanted(file.name);
        if (limit === null) return false;
        if (file.originalSize > limit) {
          throw new ImportError(
            `“${file.name}” in this file is larger than Groove Mate reads (${Math.round(limit / MB)} MB).`,
          );
        }
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('This Groove Mate file is damaged: it could not be unpacked.');
  }
}

function parseJson(bytes: Uint8Array | undefined, what: string): unknown {
  if (!bytes) throw new ImportError(`This Groove Mate file is missing ${what}.`);
  try {
    return JSON.parse(strFromU8(bytes));
  } catch {
    throw new ImportError(`This Groove Mate file is damaged: ${what} is not valid JSON.`);
  }
}

/** Check the first bytes: a ZIP, or say what it is instead. */
function sniff(bytes: Uint8Array): void {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return; // "PK"
  const head = strFromU8(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<')) {
    throw new ImportError(
      'This is a web page, not a Groove Mate file. Download the file itself, not the page that links to it.',
    );
  }
  throw new ImportError('This is not a Groove Mate file.');
}

/** The manifest's format and version, or why it can't be read. */
function checkManifest(raw: unknown): Record<string, unknown> {
  if (!isObject(raw) || (raw['format'] !== SONG_FORMAT && raw['format'] !== LIBRARY_FORMAT)) {
    throw new ImportError('This ZIP file is not a Groove Mate file (its manifest is not ours).');
  }
  const version = raw['formatVersion'];
  if (typeof version !== 'number' || version > FORMAT_VERSION) {
    throw new ImportError(
      'This file was made by a newer version of Groove Mate. Update Groove Mate (reload the page) and try again.',
    );
  }
  return raw;
}

/** A `.groovemate` file: one song, or a whole-library backup. Throws ImportError. */
export function readGrooveMate(bytes: Uint8Array, now = Date.now()): ReadFile {
  sniff(bytes);
  const head = unzip(bytes, (name) => (name === 'manifest.json' ? LIMITS.manifest : null));
  const manifest = checkManifest(parseJson(head['manifest.json'], 'its manifest'));
  if (manifest['format'] === SONG_FORMAT) {
    return { kind: 'song', song: readSong(bytes, manifest, now) };
  }
  const songs = manifest['songs'];
  if (!Array.isArray(songs)) throw new ImportError('This backup lists no songs.');
  const paths = songs.map((s: unknown) => (isObject(s) ? s['path'] : null));
  if (!paths.every(safePath)) throw new ImportError('This backup lists a song at a bad path.');
  const inner = unzip(bytes, (name) => (paths.includes(name) ? Infinity : null));
  return {
    kind: 'library',
    songs: paths.map((path) => {
      const song = inner[path];
      if (!song) throw new ImportError(`This backup is missing “${path}”.`);
      const read = readGrooveMate(song, now);
      if (read.kind !== 'song') throw new ImportError(`“${path}” in this backup is not a song.`);
      return read.song;
    }),
  };
}

function readSong(bytes: Uint8Array, manifest: Record<string, unknown>, now: number): ReadSong {
  const title = typeof manifest['title'] === 'string' ? manifest['title'] : 'Untitled';
  const score = isObject(manifest['score']) ? manifest['score'] : {};
  const recordings = Array.isArray(manifest['recordings']) ? manifest['recordings'] : [];
  const syncMaps = Array.isArray(manifest['syncMaps']) ? manifest['syncMaps'] : [];
  // Every path the manifest names, with its size limit.
  const limits = new Map<string, number>();
  const name = (path: unknown, limit: number) => {
    if (path === undefined) return;
    if (!safePath(path))
      throw new ImportError(`This Groove Mate file names a bad path: ${String(path)}`);
    limits.set(path, limit);
  };
  name(score['path'], LIMITS.json);
  name(manifest['practicePath'], LIMITS.json);
  name(manifest['projectPath'], LIMITS.json);
  for (const r of recordings) {
    if (!isObject(r)) continue;
    name(r['metadataPath'], LIMITS.json);
    name(r['audioPath'], LIMITS.audio);
  }
  for (const s of syncMaps) if (isObject(s)) name(s['path'], LIMITS.json);
  const files = unzip(bytes, (n) => limits.get(n) ?? null);
  for (const path of limits.keys()) {
    if (!files[path]) throw new ImportError(`This Groove Mate file is missing “${path}”.`);
  }

  // The score: checked by the Song JSON rules (DATA_FORMAT §2).
  const record = parseJson(files[score['path'] as string], 'its score');
  const backup = { kind: BACKUP_KIND, schemaVersion: SCHEMA_VERSION, grooves: [record] };
  const [check] = checkBackupText(JSON.stringify(backup), now);
  const problems: ImportProblem[] = [];
  const at = (where: string) => `${title}: ${where}`;

  const practiceRaw =
    typeof manifest['practicePath'] === 'string'
      ? parseJson(files[manifest['practicePath']], 'its practice settings')
      : null;
  const projectRaw =
    typeof manifest['projectPath'] === 'string'
      ? parseJson(files[manifest['projectPath']], 'its song details')
      : null;

  const read: ReadRecording[] = [];
  for (const entry of recordings) {
    if (!isObject(entry)) continue;
    const recording = parseJson(files[entry['metadataPath'] as string], 'a recording');
    if (!validRecording(recording)) {
      problems.push({
        severity: 'warning',
        where: at('recording'),
        message: 'a recording’s details could not be read, so it is left out',
      });
      continue;
    }
    const syncEntry = syncMaps.find((s) => isObject(s) && s['recordingId'] === recording.id);
    let sync: SyncMap | null = null;
    if (isObject(syncEntry)) {
      const raw = parseJson(files[syncEntry['path'] as string], 'a sync map');
      if (validSync(raw)) sync = raw;
      else {
        problems.push({
          severity: 'warning',
          where: at(`recording “${recording.name}”`),
          message: 'its sync could not be read, so it starts from the song’s tempo',
        });
      }
    }
    const audioPath = entry['audioPath'];
    read.push({
      recording,
      sync,
      audio: typeof audioPath === 'string' ? files[audioPath]! : null,
    });
  }

  return {
    title,
    check: check!,
    info: isObject(projectRaw) ? readInfo(projectRaw) : { title },
    practice: isObject(practiceRaw) ? (practiceRaw as Partial<PracticeSettings>) : null,
    recordings: read,
    problems,
  };
}

/** The `project.json` fields of the right types; others are left out (defaults are used). */
function readInfo(raw: Record<string, unknown>): Partial<ProjectInfo> {
  const info: Partial<ProjectInfo> = {};
  const str = (k: keyof ProjectInfo) =>
    typeof raw[k] === 'string' && ((info as Record<string, unknown>)[k] = raw[k]);
  const num = (k: keyof ProjectInfo) =>
    typeof raw[k] === 'number' &&
    Number.isFinite(raw[k]) &&
    ((info as Record<string, unknown>)[k] = raw[k]);
  str('id');
  str('title');
  str('artist');
  str('arrangement');
  num('createdAt');
  num('updatedAt');
  if (typeof raw['folder'] === 'string' || raw['folder'] === null) info.folder = raw['folder'];
  if (typeof raw['favorite'] === 'boolean') info.favorite = raw['favorite'];
  if (typeof raw['lastPlayedAt'] === 'number' || raw['lastPlayedAt'] === null) {
    info.lastPlayedAt = raw['lastPlayedAt'];
  }
  if (typeof raw['activeRecordingId'] === 'string')
    info.activeRecordingId = raw['activeRecordingId'];
  if (isObject(raw['attribution'])) info.attribution = raw['attribution'] as Attribution;
  return info;
}

function validRecording(raw: unknown): raw is Recording {
  if (!isObject(raw)) return false;
  return (
    typeof raw['id'] === 'string' &&
    !!raw['id'] &&
    typeof raw['name'] === 'string' &&
    typeof raw['mimeType'] === 'string' &&
    typeof raw['sha256'] === 'string' &&
    typeof raw['durationSec'] === 'number'
  );
}

function validSync(raw: unknown): raw is SyncMap {
  if (!isObject(raw)) return false;
  const finite = (k: string) => typeof raw[k] === 'number' && Number.isFinite(raw[k]);
  return (
    typeof raw['id'] === 'string' &&
    (raw['mode'] === 'fixed' || raw['mode'] === 'anchors') &&
    finite('originalBpm') &&
    (raw['originalBpm'] as number) > 0 &&
    finite('firstDownbeatSec') &&
    finite('offsetSec') &&
    Array.isArray(raw['anchors']) &&
    (raw['pauses'] === undefined || Array.isArray(raw['pauses']))
  );
}

// ---------------------------------------------------------------------------- audio match

export type AudioMatch = 'exact' | 'close' | 'different';

/**
 * Is a student's copy the recording the sync was made for (DATA_FORMAT §6)? The same bytes;
 * else within ±0.5 s, probably the same master in another encoding; else different.
 */
export function matchAudio(
  expected: { sha256: string; durationSec: number },
  actual: { sha256: string; durationSec: number },
): AudioMatch {
  if (expected.sha256 === actual.sha256) return 'exact';
  return Math.abs(expected.durationSec - actual.durationSec) <= 0.5 ? 'close' : 'different';
}
