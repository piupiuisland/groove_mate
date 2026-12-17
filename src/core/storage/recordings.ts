// SPDX-License-Identifier: GPL-2.0-only
/**
 * Recordings of a project (DATA_FORMAT §3.2, §5): metadata in `recordings`, the original
 * bytes in `audio` (never re-encoded), the waveform peaks in `peaks`, and the sync maps in
 * `syncMaps`. Removing a recording removes all four.
 */
import type { Peaks } from '../sync/analysis/peaks.ts';
import type { SyncMap } from '../sync/syncMap.ts';
import { completed, done, Store } from './db.ts';

export interface Recording {
  schemaVersion: 1;
  id: string;
  projectId: string;
  /** Original file name. */
  name: string;
  mimeType: string;
  byteLength: number;
  /** "sha256:<hex>" of the original bytes. */
  sha256: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  addedAt: number;
  /**
   * The audio entry holding this recording's bytes, when another recording's (a level of the
   * same song shares its audio, stored once). Absent: its own, under its id.
   */
  audioId?: string;
}

/** Where a recording's bytes are stored. */
export const audioKey = (r: Pick<Recording, 'id' | 'audioId'>): string => r.audioId ?? r.id;

/**
 * A recording's file. Kept as bytes, not a Blob: WebKit refuses Blobs in IndexedDB in
 * ephemeral sessions (Safari private windows).
 */
export interface AudioEntry {
  id: string;
  bytes: ArrayBuffer;
  type: string;
}

export type { Peaks };

export class RecordingStore {
  private readonly db: IDBDatabase;
  private readonly recordings: Store<Recording>;
  private readonly audio: Store<AudioEntry>;
  private readonly peaks: Store<Peaks>;
  private readonly syncMaps: Store<SyncMap>;

  constructor(db: IDBDatabase) {
    this.db = db;
    this.recordings = new Store<Recording>(db, 'recordings');
    this.audio = new Store<AudioEntry>(db, 'audio');
    this.peaks = new Store<Peaks>(db, 'peaks');
    this.syncMaps = new Store<SyncMap>(db, 'syncMaps');
  }

  /** Save a new recording with its bytes, peaks and first sync map, in one transaction. */
  async add(recording: Recording, blob: Blob, peaks: Peaks, sync: SyncMap): Promise<void> {
    const bytes = await blob.arrayBuffer(); // before the transaction: it must not wait
    const tx = this.db.transaction(['recordings', 'audio', 'peaks', 'syncMaps'], 'readwrite');
    tx.objectStore('recordings').put(recording);
    tx.objectStore('audio').put({ id: recording.id, bytes, type: blob.type } satisfies AudioEntry);
    tx.objectStore('peaks').put(peaks);
    tx.objectStore('syncMaps').put(sync);
    await completed(tx);
  }

  get(id: string): Promise<Recording | undefined> {
    return this.recordings.get(id);
  }

  /** A recording's audio entry (its own, or the one it shares). */
  private async entry(id: string): Promise<AudioEntry | undefined> {
    const recording = await this.recordings.get(id);
    return this.audio.get(recording ? audioKey(recording) : id);
  }

  async blob(id: string): Promise<Blob | undefined> {
    const entry = await this.entry(id);
    return entry && new Blob([entry.bytes], { type: entry.type });
  }

  async bytes(id: string): Promise<ArrayBuffer | undefined> {
    return (await this.entry(id))?.bytes;
  }

  getPeaks(recordingId: string): Promise<Peaks | undefined> {
    return this.peaks.get(recordingId);
  }

  /** The recording's sync map (one per recording in v1). */
  async syncOf(recordingId: string): Promise<SyncMap | undefined> {
    const index = this.db.transaction('syncMaps').objectStore('syncMaps').index('recordingId');
    const [first] = await done(index.getAll(recordingId) as IDBRequest<SyncMap[]>);
    return first;
  }

  saveSync(sync: SyncMap): Promise<void> {
    return this.syncMaps.put(sync);
  }

  /** Every recording of every song (for the storage view). */
  all(): Promise<Recording[]> {
    return this.recordings.getAll();
  }

  async listByProject(projectId: string): Promise<Recording[]> {
    const index = this.db.transaction('recordings').objectStore('recordings').index('projectId');
    const all = await done(index.getAll(projectId) as IDBRequest<Recording[]>);
    return all.sort((a, b) => a.addedAt - b.addedAt);
  }

  /** A project's recordings and their sync maps, by key (to remove them in a transaction). */
  async keysOf(projectId: string): Promise<{ recordings: string[]; syncMaps: IDBValidKey[] }> {
    const recordings = (await this.listByProject(projectId)).map((r) => r.id);
    const syncMaps: IDBValidKey[] = [];
    for (const id of recordings) {
      const index = this.db.transaction('syncMaps').objectStore('syncMaps').index('recordingId');
      syncMaps.push(...(await done(index.getAllKeys(id))));
    }
    return { recordings, syncMaps };
  }

  /**
   * Remove a recording and everything that belongs to it. Its audio stays while another
   * recording still shares it (another level of the song).
   */
  async remove(id: string): Promise<void> {
    const tx = this.db.transaction(
      ['recordings', 'audio', 'peaks', 'syncMaps', 'syncHistory'],
      'readwrite',
    );
    const recordings = tx.objectStore('recordings');
    const all = recordings.getAll() as IDBRequest<Recording[]>;
    all.onsuccess = () => {
      const gone = all.result.find((r) => r.id === id);
      const key = gone ? audioKey(gone) : id;
      if (!all.result.some((r) => r.id !== id && audioKey(r) === key)) {
        tx.objectStore('audio').delete(key);
      }
      recordings.delete(id);
    };
    tx.objectStore('peaks').delete(id);
    const maps = tx.objectStore('syncMaps');
    const request = maps.index('recordingId').getAllKeys(id);
    request.onsuccess = () => {
      for (const key of request.result) {
        maps.delete(key);
        tx.objectStore('syncHistory').delete(key);
      }
    };
    await completed(tx);
  }

  /** Remove every recording of a project (when the project is deleted). */
  async removeProject(projectId: string): Promise<void> {
    for (const recording of await this.listByProject(projectId)) await this.remove(recording.id);
  }
}
