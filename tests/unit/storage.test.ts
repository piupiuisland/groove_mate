// SPDX-License-Identifier: GPL-2.0-only
// The IndexedDB library, against fake-indexeddb (a fresh factory per test).
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { planFromSongJson } from '../../src/core/bundle/import.ts';
import { readFileSync } from 'node:fs';
import { DB_NAME, DB_VERSION, openDatabase } from '../../src/core/storage/db.ts';
import { newProject, type Project } from '../../src/core/storage/project.ts';
import { migrate, ProjectLibrary } from '../../src/core/storage/projects.ts';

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
      'settings',
      'syncHistory',
      'syncMaps',
    ]);
    const tx = db.transaction([...db.objectStoreNames]);
    const indexes = (name: string) => [...tx.objectStore(name).indexNames].sort();
    expect(indexes('projects')).toEqual(['updatedAt']);
    expect(indexes('recordings')).toEqual(['projectId']);
    expect(indexes('syncMaps')).toEqual(['projectId', 'recordingId']);
    expect(tx.objectStore('peaks').keyPath).toBe('recordingId');
    expect(tx.objectStore('syncHistory').keyPath).toBe('syncMapId');
    expect(tx.objectStore('settings').keyPath).toBe('key');
    db.close();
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
});
