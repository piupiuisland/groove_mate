// SPDX-License-Identifier: GPL-2.0-only
/** The project library in IndexedDB. Objects are migrated lazily on read (DATA_FORMAT §5). */
import { newId as randomId } from '../groove/library.ts';
import { completed, openDatabase, Store, type OpenOptions } from './db.ts';
import { defaultPracticeSettings, type Level, type Project } from './project.ts';
import { SessionStore } from './sessions.ts';
import {
  audioKey,
  RecordingStore,
  type AudioEntry,
  type Peaks,
  type Recording,
} from './recordings.ts';
import type { SyncMap } from '../sync/syncMap.ts';

/**
 * A recording to store with its song: its bytes, peaks and sync map. No blob: it shares the
 * audio already stored under its `audioId` (another level of the song).
 */
export interface SongRecording {
  recording: Recording;
  blob?: Blob | undefined;
  peaks: Peaks;
  sync: SyncMap;
}

export class ProjectLibrary {
  private readonly db: IDBDatabase;
  private readonly projects: Store<Project>;
  /** The projects' recordings, audio, peaks and sync maps. */
  readonly recordings: RecordingStore;
  /** Practice history: each song's sessions. */
  readonly sessions: SessionStore;

  constructor(db: IDBDatabase) {
    this.db = db;
    this.projects = new Store<Project>(db, 'projects');
    this.recordings = new RecordingStore(db);
    this.sessions = new SessionStore(db);
  }

  static async open(options?: OpenOptions): Promise<ProjectLibrary> {
    return new ProjectLibrary(await openDatabase(options));
  }

  /** Every project, most recently changed first. */
  async list(): Promise<Project[]> {
    const all = (await this.projects.getAll()).map(migrate);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async get(id: string): Promise<Project | undefined> {
    const project = await this.projects.get(id);
    return project && migrate(project);
  }

  add(...projects: Project[]): Promise<void> {
    return this.projects.put(...projects);
  }

  /**
   * Save changes. A change to the song itself stamps updatedAt (the library sorts by it);
   * practice settings such as the view mode don't (`touch: false`).
   */
  async save(project: Project, { now = Date.now(), touch = true } = {}): Promise<Project> {
    const saved = touch ? { ...project, updatedAt: now } : project;
    await this.projects.put(saved);
    return saved;
  }

  /**
   * Store a song with its recordings, all in one transaction: all of it, or nothing (a full
   * disk, say, leaves the library as it was). `replace`: the song with the same id goes first,
   * with its recordings (an import's "replace", DATA_FORMAT §6).
   */
  async putSong(project: Project, recordings: SongRecording[], { replace = false } = {}) {
    // Read before the transaction: it must not wait for anything else.
    const old = replace ? await this.recordings.keysOf(project.id) : null;
    const bytes = await Promise.all(recordings.map((r) => r.blob?.arrayBuffer()));
    // Audio the old recordings had that others still use (other levels) is kept.
    let oldAudio: string[] = [];
    if (old?.recordings.length) {
      const all = await this.recordings.all();
      const leaving = new Set(old.recordings);
      const used = new Set(all.filter((r) => !leaving.has(r.id)).map(audioKey));
      for (const r of recordings) used.add(audioKey(r.recording));
      oldAudio = all
        .filter((r) => leaving.has(r.id))
        .map(audioKey)
        .filter((key) => !used.has(key));
    }
    const tx = this.db.transaction(
      ['projects', 'recordings', 'audio', 'peaks', 'syncMaps', 'syncHistory'],
      'readwrite',
    );
    const done = completed(tx);
    try {
      for (const id of old?.recordings ?? []) {
        tx.objectStore('recordings').delete(id);
        tx.objectStore('peaks').delete(id);
      }
      for (const key of oldAudio) tx.objectStore('audio').delete(key);
      for (const key of old?.syncMaps ?? []) {
        tx.objectStore('syncMaps').delete(key);
        tx.objectStore('syncHistory').delete(key);
      }
      recordings.forEach(({ recording, blob, peaks, sync }, i) => {
        tx.objectStore('recordings').put(recording);
        if (blob) {
          tx.objectStore('audio').put({
            id: audioKey(recording),
            bytes: bytes[i]!,
            type: blob.type,
          } satisfies AudioEntry);
        }
        tx.objectStore('peaks').put(peaks);
        tx.objectStore('syncMaps').put(sync);
      });
      tx.objectStore('projects').put(project);
    } catch (e) {
      // A write refused at once (bad data) doesn't end the transaction: without this, what
      // was asked before it (the old song's removal) would still be saved.
      tx.abort();
      void done.catch(() => {});
      throw e;
    }
    await done;
  }

  /**
   * A copy of a song as a new one: its score, settings and recordings (their audio, peaks and
   * sync too, so the copy plays and follows at once), all with new ids. Not a favorite, not
   * played yet; in the same folder.
   */
  async duplicate(id: string, { now = Date.now(), newId = randomId } = {}): Promise<Project> {
    const project = await this.get(id);
    if (!project) throw new Error('The song is no longer in the library');
    // A copy of a level is a song on its own.
    const copy: Project = {
      ...project,
      id: newId(),
      title: `${project.title} (copy)`,
      favorite: false,
      lastPlayedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    delete copy.group;
    const recordings = await this.copyRecordings(project, copy, { share: false, newId });
    await this.putSong(copy, recordings);
    return copy;
  }

  /**
   * Add a level to a song (Phase 6): `fresh`, a new song made from another score, becomes
   * level `level` of `baseId`'s group (made now if the song was on its own: it is level 1).
   * It takes the song's title, artist, folder and favorite, its practice settings but loops
   * (they point at the other score's bars), and its recordings: their audio shared, not
   * copied, and their sync (tempo, bar 1, pauses) to start from.
   */
  async addLevel(
    baseId: string,
    level: Level,
    fresh: Project,
    { now = Date.now(), newId = randomId } = {},
  ): Promise<{ base: Project; added: Project }> {
    let base = await this.get(baseId);
    if (!base) throw new Error('The song is no longer in the library');
    const groupId = base.group?.id ?? newId();
    const taken = (await this.list()).some(
      (p) => p.group?.id === groupId && p.group.level === level,
    );
    if (taken || (!base.group && level === 1)) {
      throw new Error(`The song already has a level ${level}`);
    }
    if (!base.group) {
      base = await this.save({ ...base, group: { id: groupId, level: 1 } }, { now, touch: false });
    }
    const added: Project = {
      ...fresh,
      title: base.title,
      artist: base.artist,
      folder: base.folder,
      favorite: base.favorite,
      group: { id: groupId, level },
      createdAt: now,
      updatedAt: now,
      practice: {
        ...base.practice,
        loop: { ...base.practice.loop, enabled: false, range: null },
        savedLoops: [],
      },
    };
    const recordings = await this.copyRecordings(base, added, { share: true, newId });
    await this.putSong(added, recordings);
    return { base, added };
  }

  /**
   * `from`'s recordings for `to` (which takes their new ids and active one): with new ids,
   * their peaks and sync (pointed at `to`'s score). `share`: the audio stays where it is,
   * shared; else it is copied.
   */
  private async copyRecordings(
    from: Project,
    to: Project,
    { share, newId }: { share: boolean; newId: () => string },
  ): Promise<SongRecording[]> {
    const ids = new Map<string, string>();
    const recordings: SongRecording[] = [];
    for (const recording of await this.recordings.listByProject(from.id)) {
      const [blob, peaks, sync] = await Promise.all([
        share ? undefined : this.recordings.blob(recording.id),
        this.recordings.getPeaks(recording.id),
        this.recordings.syncOf(recording.id),
      ]);
      if ((!share && !blob) || !peaks || !sync) continue; // incomplete: left out
      const recordingId = newId();
      ids.set(recording.id, recordingId);
      const own: Recording = { ...recording };
      delete own.audioId;
      recordings.push({
        recording: share
          ? { ...own, id: recordingId, projectId: to.id, audioId: audioKey(recording) }
          : { ...own, id: recordingId, projectId: to.id },
        blob,
        peaks: { ...peaks, recordingId },
        sync: {
          ...sync,
          id: newId(),
          projectId: to.id,
          recordingId,
          scoreHash: to.score.scoreHash,
        },
      });
    }
    const recordingIds = from.recordingIds.flatMap((r) => ids.get(r) ?? []);
    to.recordingIds = recordingIds;
    to.activeRecordingId =
      (from.activeRecordingId && ids.get(from.activeRecordingId)) || recordingIds.at(-1) || null;
    if (!recordingIds.length) to.practice = { ...to.practice, source: 'score' };
    return recordings;
  }

  /** Remove a project with its recordings and their audio, peaks and sync maps. */
  async delete(id: string): Promise<void> {
    await this.recordings.removeProject(id);
    await this.sessions.removeProject(id);
    await this.projects.delete(id);
  }
}

/**
 * Fill in settings added after a project was stored. Shallow: a new top-level setting gets
 * its default, but a new field inside a nested one (countIn, loop, mixer) does not; merge
 * those one level deeper when such a field is added.
 */
export function migrate(project: Project): Project {
  return { ...project, practice: { ...defaultPracticeSettings(), ...project.practice } };
}
