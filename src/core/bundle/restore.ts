// SPDX-License-Identifier: GPL-2.0-only
/**
 * A song read from a `.groovemate` file, made into a project with its recordings again
 * (DATA_FORMAT §6): the recordings' audio from the file, or the copy the user picks, checked
 * against the one the sync was made for.
 */
import { newId } from '../groove/library.ts';
import { defaultPracticeSettings, newProject, type Project } from '../storage/project.ts';
import { matchAudio, type AudioMatch, type ReadSong } from './bundle.ts';
import { recordingFromBytes, type AudioDeps, type NewRecording } from './recording.ts';

/** An audio file the user picked for a recording the song file has without its audio. */
export interface PickedAudio {
  bytes: ArrayBuffer;
  name: string;
  type: string;
}

export interface RestoredSong {
  project: Project;
  recordings: NewRecording[];
  /** How each recording kept compares with the one its sync was made for (by its old id). */
  matches: Map<string, AudioMatch>;
  /** Recordings left out: no audio in the file, and none picked (their names). */
  leftOut: string[];
}

export interface RestoreOptions {
  /**
   * Keep the file's Groove Mate ids (a new song, or replacing the one with the same id);
   * false makes new ones ("keep both", DATA_FORMAT §6).
   */
  keepIds: boolean;
  /** Audio picked for recordings without audio in the file, by recording id. */
  picked?: Map<string, PickedAudio>;
  deps: Pick<AudioDeps, 'decode' | 'peaks' | 'now'>;
  /**
   * With new ids: the new level group id for each in the file, shared by the songs of one
   * import, so the levels of a song stay together, apart from the ones already here.
   */
  groups?: Map<string, string>;
}

/** The project and recordings for a song read from a file; null if its score can't be used. */
export async function restoreSong(
  read: ReadSong,
  { keepIds, picked = new Map(), deps, groups = new Map() }: RestoreOptions,
): Promise<RestoredSong | null> {
  const record = read.check.record;
  if (!record) return null;
  const now = deps.now ?? Date.now();
  const { info } = read;
  const groupId = (id: string) => {
    if (keepIds) return id;
    if (!groups.has(id)) groups.set(id, newId());
    return groups.get(id)!;
  };
  const base = await newProject(record, 'bundle', now, keepIds && info.id ? info.id : newId());
  let project: Project = {
    ...base,
    title: info.title ?? read.title,
    artist: info.artist ?? '',
    arrangement: info.arrangement ?? '',
    folder: info.folder !== undefined ? info.folder : base.folder,
    favorite: info.favorite ?? false,
    lastPlayedAt: info.lastPlayedAt ?? null,
    createdAt: info.createdAt ?? now,
    updatedAt: info.updatedAt ?? now,
    ...(info.attribution && { attribution: info.attribution }),
    ...(info.group && { group: { ...info.group, id: groupId(info.group.id) } }),
    practice: { ...defaultPracticeSettings(), ...read.practice, schemaVersion: 1 },
  };

  const recordings: NewRecording[] = [];
  const matches = new Map<string, AudioMatch>();
  const leftOut: string[] = [];
  const ids = new Map<string, string>();
  for (const { recording, sync, audio } of read.recordings) {
    const pick = picked.get(recording.id);
    const bytes = audio
      ? audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength)
      : pick?.bytes;
    if (!bytes) {
      leftOut.push(recording.name);
      continue;
    }
    const recordingId = keepIds ? recording.id : newId();
    const created = await recordingFromBytes(
      bytes as ArrayBuffer,
      audio ? recording.name : pick!.name,
      audio ? recording.mimeType : pick!.type,
      project,
      { ...deps, now, recordingId },
    );
    if (audio) created.recording = { ...created.recording, addedAt: recording.addedAt ?? now };
    if (sync) {
      created.sync = {
        ...sync,
        id: keepIds ? sync.id : newId(),
        projectId: project.id,
        recordingId,
        scoreHash: project.score.scoreHash,
      };
    }
    matches.set(recording.id, matchAudio(recording, created.recording));
    ids.set(recording.id, recordingId);
    recordings.push(created);
  }

  const recordingIds = recordings.map((r) => r.recording.id);
  const active =
    (info.activeRecordingId && ids.get(info.activeRecordingId)) || recordingIds.at(-1) || null;
  project = {
    ...project,
    recordingIds,
    activeRecordingId: active,
    practice: {
      ...project.practice,
      source: recordingIds.length ? project.practice.source : 'score',
    },
  };
  return { project, recordings, matches, leftOut };
}

/** An audio file picked for a restore, by what it is known by before decoding. */
export interface AudioFile {
  name: string;
  sha256: string;
}

/**
 * Pair picked audio files with recordings that have no audio in the file ("Pick audio
 * files…"): the same bytes first; else a file of the same name, to be checked for its length
 * (`byName`: the caller decodes it, a close match within ±0.5 s). A file may serve several
 * recordings (one song kept twice). Returns the file index for each recording key.
 */
export function pairAudio(
  wanted: { key: string; recording: { name: string; sha256: string } }[],
  files: AudioFile[],
): { exact: Map<string, number>; byName: Map<string, number> } {
  const exact = new Map<string, number>();
  const byName = new Map<string, number>();
  const name = (s: string) => s.trim().toLowerCase();
  for (const { key, recording } of wanted) {
    const same = files.findIndex((f) => f.sha256 === recording.sha256);
    if (same >= 0) {
      exact.set(key, same);
      continue;
    }
    const named = files.findIndex((f) => name(f.name) === name(recording.name));
    if (named >= 0) byName.set(key, named);
  }
  return { exact, byName };
}
