// SPDX-License-Identifier: GPL-2.0-only
// The IndexedDB library, against fake-indexeddb (a fresh factory per test).
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { readFileSync } from 'node:fs';
import { DB_NAME, DB_VERSION, openDatabase } from '../../src/core/storage/db.ts';
import { newProject, type Project } from '../../src/core/storage/project.ts';
import { migrate, ProjectLibrary, type SongRecording } from '../../src/core/storage/projects.ts';
import { computePeaks } from '../../src/core/sync/analysis/peaks.ts';
import { defaultSyncMap } from '../../src/core/sync/syncMap.ts';

const record = planFromSongJson(readFileSync('examples/song-structure.json', 'utf8'), 's.json')
  .items[0]!.record!;
const project = (id: string, updatedAt: number): Promise<Project> =>
  newProject(record, 'groove-studio-backup', updatedAt, id);

describe('database', () => {
  it('creates every store of DATA_FORMAT §5 with its indexes', async () => {
    const db = await openDatabase({ factory: new IDBFactory() });
    expect(db.name).toBe(DB_NAME);
    expect(db.version).toBe(DB_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual([
      'audio',
      'peaks',
      'projects',
      'recordings',
      'sessions',
      'settings',
      'syncHistory',
      'syncMaps',
    ]);
    const tx = db.transaction([...db.objectStoreNames]);
    const indexes = (name: string) => [...tx.objectStore(name).indexNames].sort();
    expect(indexes('projects')).toEqual(['updatedAt']);
    expect(indexes('recordings')).toEqual(['projectId']);
    expect(indexes('sessions')).toEqual(['projectId']);
    expect(indexes('syncMaps')).toEqual(['projectId', 'recordingId']);
    expect(tx.objectStore('peaks').keyPath).toBe('recordingId');
    expect(tx.objectStore('syncHistory').keyPath).toBe('syncMapId');
    expect(tx.objectStore('settings').keyPath).toBe('key');
    db.close();
  });

  it('upgrades a version 1 database: its songs kept, the sessions store added', async () => {
    const factory = new IDBFactory();
    const old = await project('old', 1);
    const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const os = request.result.createObjectStore('projects', { keyPath: 'id' });
        os.createIndex('updatedAt', 'updatedAt');
        os.put(old);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('open failed'));
    });
    v1.close();
    const library = await ProjectLibrary.open({ factory });
    expect((await library.list()).map((p) => p.id)).toEqual(['old']);
    expect(await library.sessions.listByProject('old')).toEqual([]);
  });

  it('closes itself when a newer version opens elsewhere, so the upgrade can go ahead', async () => {
    const factory = new IDBFactory();
    const onVersionChange = vi.fn();
    const old = await openDatabase({ factory, onVersionChange });
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB_NAME, DB_VERSION + 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('open failed'));
    });
    expect(onVersionChange).toHaveBeenCalledOnce();
    expect(() => old.transaction('projects')).toThrow();
    upgraded.close();
  });
});

describe('project library', () => {
  it('adds, lists most recent first, gets and deletes', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    await library.add(await project('a', 1), await project('b', 3), await project('c', 2));
    expect((await library.list()).map((p) => p.id)).toEqual(['b', 'c', 'a']);
    expect((await library.get('c'))?.title).toBe(record.name);
    expect(await library.get('nope')).toBeUndefined();
    await library.delete('b');
    expect((await library.list()).map((p) => p.id)).toEqual(['c', 'a']);
  });

  it('stamps updatedAt on a song change but not on a practice setting', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const a = await project('a', 1);
    await library.add(a, await project('b', 2));
    await library.save(
      { ...a, practice: { ...a.practice, viewMode: 'unrolled' } },
      { touch: false },
    );
    expect((await library.get('a'))?.updatedAt).toBe(1);
    expect((await library.get('a'))?.practice.viewMode).toBe('unrolled');
    expect((await library.list())[0]!.id).toBe('b');
    await library.save({ ...a, title: 'New' }, { now: 5 });
    expect((await library.list())[0]).toMatchObject({ id: 'a', title: 'New', updatedAt: 5 });
  });

  it('fills settings missing from older projects on read', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const a = await project('a', 1);
    const old = { ...a, practice: { viewMode: 'unrolled' } } as unknown as Project;
    await library.add(old);
    const read = await library.get('a');
    expect(read?.practice).toEqual({ ...a.practice, viewMode: 'unrolled' });
    expect(migrate(old)).toEqual(read);
  });

  /** A recording of `projectId`, with its audio, peaks and sync map. */
  const recordingOf = (projectId: string, id: string, byte: number): SongRecording => ({
    recording: {
      schemaVersion: 1,
      id,
      projectId,
      name: `${id}.wav`,
      mimeType: 'audio/wav',
      byteLength: 3,
      sha256: `sha256:${id}`,
      durationSec: 10,
      sampleRate: 48000,
      channels: 1,
      addedAt: 1,
    },
    blob: new Blob([new Uint8Array([byte, 2, 3])], { type: 'audio/wav' }),
    peaks: computePeaks(id, [new Float32Array(480)]),
    sync: defaultSyncMap({
      id: `s-${id}`,
      projectId,
      recordingId: id,
      scoreHash: 'sha256:x',
      songBpm: 100,
      now: 1,
    }),
  });

  it('stores a song with its recordings at once; replacing removes the old recordings', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const a = await project('a', 1);
    await library.putSong({ ...a, recordingIds: ['r1'] }, [recordingOf('a', 'r1', 1)]);
    expect((await library.recordings.listByProject('a')).map((r) => r.id)).toEqual(['r1']);
    // Replaced by a song with another recording: r1 and its sync map are gone.
    await library.putSong(
      { ...a, title: 'New', recordingIds: ['r2'] },
      [recordingOf('a', 'r2', 2)],
      {
        replace: true,
      },
    );
    expect((await library.get('a'))?.title).toBe('New');
    expect((await library.recordings.listByProject('a')).map((r) => r.id)).toEqual(['r2']);
    expect(await library.recordings.syncOf('r1')).toBeUndefined();
    expect(new Uint8Array((await library.recordings.bytes('r2'))!)[0]).toBe(2);
    // Replaced by the same ids (a song file of this one): kept, not removed after writing.
    await library.putSong({ ...a, recordingIds: ['r2'] }, [recordingOf('a', 'r2', 3)], {
      replace: true,
    });
    expect(new Uint8Array((await library.recordings.bytes('r2'))!)[0]).toBe(3);
    expect((await library.recordings.syncOf('r2'))?.id).toBe('s-r2');
  });

  it('a write that fails leaves the song it was to replace as it was', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const a = await project('a', 1);
    await library.putSong({ ...a, recordingIds: ['r1'] }, [recordingOf('a', 'r1', 1)]);
    const broken = recordingOf('a', 'r2', 2);
    // Peaks without their key: refused by the database.
    broken.peaks = { ...broken.peaks, recordingId: undefined } as unknown as typeof broken.peaks;
    await expect(
      library.putSong({ ...a, title: 'New', recordingIds: ['r2'] }, [broken], { replace: true }),
    ).rejects.toThrow();
    expect((await library.get('a'))?.title).toBe(record.name);
    expect((await library.recordings.listByProject('a')).map((r) => r.id)).toEqual(['r1']);
    expect(await library.recordings.bytes('r1')).toBeDefined();
    expect((await library.recordings.syncOf('r1'))?.id).toBe('s-r1');
  });

  it('duplicates a song with its recordings, audio, peaks and sync under new ids', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    const a = await project('a', 1);
    await library.putSong(
      {
        ...a,
        folder: 'Lessons',
        favorite: true,
        lastPlayedAt: 5,
        recordingIds: ['r1', 'r2'],
        activeRecordingId: 'r1',
        practice: { ...a.practice, source: 'recording', playbackRate: 0.75 },
      },
      [recordingOf('a', 'r1', 1), recordingOf('a', 'r2', 2)],
    );
    let n = 0;
    const copy = await library.duplicate('a', { now: 9, newId: () => `n${++n}` });

    expect(copy).toMatchObject({
      id: 'n1',
      title: `${record.name} (copy)`,
      folder: 'Lessons',
      favorite: false,
      lastPlayedAt: null,
      createdAt: 9,
      updatedAt: 9,
      recordingIds: ['n2', 'n4'],
      activeRecordingId: 'n2',
    });
    expect(copy.practice.playbackRate).toBe(0.75);
    expect(copy.practice.source).toBe('recording');
    expect(await library.get('n1')).toEqual(copy);
    const copied = await library.recordings.listByProject('n1');
    expect(copied.map((r) => [r.id, r.name])).toEqual([
      ['n2', 'r1.wav'],
      ['n4', 'r2.wav'],
    ]);
    expect(new Uint8Array((await library.recordings.bytes('n4'))!)[0]).toBe(2);
    expect((await library.recordings.getPeaks('n2'))?.recordingId).toBe('n2');
    expect(await library.recordings.syncOf('n2')).toMatchObject({
      id: 'n3',
      projectId: 'n1',
      recordingId: 'n2',
    });
    // The original is as it was; deleting the copy leaves it so.
    await library.delete('n1');
    expect((await library.recordings.listByProject('a')).map((r) => r.id)).toEqual(['r1', 'r2']);
    expect((await library.recordings.syncOf('r1'))?.id).toBe('s-r1');
    expect((await library.get('a'))?.favorite).toBe(true);
  });

  it('a song without recordings is duplicated as score only', async () => {
    const library = await ProjectLibrary.open({ factory: new IDBFactory() });
    await library.add(await project('a', 1));
    const copy = await library.duplicate('a', { now: 2 });
    expect(copy.id).not.toBe('a');
    expect(copy.recordingIds).toEqual([]);
    expect(copy.practice.source).toBe('score');
    expect((await library.list()).map((p) => p.id)).toEqual([copy.id, 'a']);
    await expect(library.duplicate('missing')).rejects.toThrow('no longer in the library');
  });
});
