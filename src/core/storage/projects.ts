// SPDX-License-Identifier: GPL-2.0-only
/** The project library in IndexedDB. Objects are migrated lazily on read (DATA_FORMAT §5). */
import { newId as randomId } from '../groove/library.ts';
import { completed, openDatabase, Store, type OpenOptions } from './db.ts';
import { defaultPracticeSettings, type Project } from './project.ts';
import { SessionStore } from './sessions.ts';
import { RecordingStore, type AudioEntry, type Peaks, type Recording } from './recordings.ts';
import type { SyncMap } from '../sync/syncMap.ts';

/** A recording to store with its song: its bytes, peaks and sync map. */
export interface SongRecording {
  recording: Recording;
  blob: Blob;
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
    const bytes = await Promise.all(recordings.map((r) => r.blob.arrayBuffer()));
    const tx = this.db.transaction(
      ['projects', 'recordings', 'audio', 'peaks', 'syncMaps', 'syncHistory'],
      'readwrite',
    );
    const done = completed(tx);
    try {
      for (const id of old?.recordings ?? []) {
        tx.objectStore('recordings').delete(id);
        tx.objectStore('audio').delete(id);
        tx.objectStore('peaks').delete(id);
      }
      for (const key of old?.syncMaps ?? []) {
        tx.objectStore('syncMaps').delete(key);
        tx.objectStore('syncHistory').delete(key);
      }
      recordings.forEach(({ recording, blob, peaks, sync }, i) => {
        tx.objectStore('recordings').put(recording);
        tx.objectStore('audio').put({
          id: recording.id,
          bytes: bytes[i]!,
          type: blob.type,
        } satisfies AudioEntry);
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
    const copy: Project = {
      ...project,
      id: newId(),
      title: `${project.title} (copy)`,
      favorite: false,
      lastPlayedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const ids = new Map<string, string>();
    const recordings: SongRecording[] = [];
    for (const recording of await this.recordings.listByProject(id)) {
      const [entry, peaks, sync] = await Promise.all([
        this.recordings.blob(recording.id),
        this.recordings.getPeaks(recording.id),
        this.recordings.syncOf(recording.id),
      ]);
      if (!entry || !peaks || !sync) continue; // incomplete: leave it out of the copy
      const recordingId = newId();
      ids.set(recording.id, recordingId);
      recordings.push({
        recording: { ...recording, id: recordingId, projectId: copy.id },
        blob: entry,
        peaks: { ...peaks, recordingId },
        sync: { ...sync, id: newId(), projectId: copy.id, recordingId },
      });
    }
    const recordingIds = project.recordingIds.flatMap((r) => ids.get(r) ?? []);
    copy.recordingIds = recordingIds;
    copy.activeRecordingId =
      (project.activeRecordingId && ids.get(project.activeRecordingId)) ||
      recordingIds.at(-1) ||
      null;
    if (!recordingIds.length) copy.practice = { ...copy.practice, source: 'score' };
    await this.putSong(copy, recordings);
    return copy;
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
