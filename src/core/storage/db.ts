// SPDX-License-Identifier: GPL-2.0-only
/**
 * The IndexedDB database `groove-mate` (DATA_FORMAT §5). Never `groove-studio`: both apps may
 * share one origin. Version 1 created the stores of v1; version 2 adds `sessions` (practice
 * history, Phase 6). An upgrade only creates the stores missing. One connection is kept open.
 */

export const DB_NAME = 'groove-mate';
export const DB_VERSION = 2;

/** Stores and indexes (version 2: `sessions`). */
const STORES: { name: string; keyPath: string; indexes: string[] }[] = [
  { name: 'projects', keyPath: 'id', indexes: ['updatedAt'] },
  { name: 'recordings', keyPath: 'id', indexes: ['projectId'] },
  { name: 'audio', keyPath: 'id', indexes: [] },
  { name: 'peaks', keyPath: 'recordingId', indexes: [] },
  { name: 'syncMaps', keyPath: 'id', indexes: ['projectId', 'recordingId'] },
  { name: 'syncHistory', keyPath: 'syncMapId', indexes: [] },
  { name: 'settings', keyPath: 'key', indexes: [] },
  { name: 'sessions', keyPath: 'id', indexes: ['projectId'] },
];

export type StoreName =
  | 'projects'
  | 'recordings'
  | 'audio'
  | 'peaks'
  | 'syncMaps'
  | 'syncHistory'
  | 'settings'
  | 'sessions';

/** A request or transaction as a promise. */
export function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export function completed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

export interface OpenOptions {
  factory?: IDBFactory;
  name?: string;
  /**
   * A newer version of the app (another tab) wants to upgrade the database. This connection
   * is closed first so the upgrade can go ahead; this tab must reload before it uses storage.
   */
  onVersionChange?: () => void;
  /** An older tab still holds the database open; the open waits until it closes. */
  onBlocked?: () => void;
}

/** Open (and create or upgrade) the database. Only Groove Mate stores are touched. */
export function openDatabase({
  factory = indexedDB,
  name = DB_NAME,
  onVersionChange,
  onBlocked,
}: OpenOptions = {}): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of STORES) {
        if (db.objectStoreNames.contains(store.name)) continue;
        const os = db.createObjectStore(store.name, { keyPath: store.keyPath });
        for (const index of store.indexes) os.createIndex(index, index);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        onVersionChange?.();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('could not open IndexedDB'));
    // Not an error: the open succeeds once the other tab closes its connection.
    request.onblocked = () => onBlocked?.();
  });
}

/** A small repository over one store. */
export class Store<T> {
  readonly db: IDBDatabase;
  readonly name: StoreName;

  constructor(db: IDBDatabase, name: StoreName) {
    this.db = db;
    this.name = name;
  }

  get(key: IDBValidKey): Promise<T | undefined> {
    return done(this.db.transaction(this.name).objectStore(this.name).get(key) as IDBRequest<T>);
  }

  getAll(): Promise<T[]> {
    return done(this.db.transaction(this.name).objectStore(this.name).getAll() as IDBRequest<T[]>);
  }

  async put(...values: T[]): Promise<void> {
    const tx = this.db.transaction(this.name, 'readwrite');
    const store = tx.objectStore(this.name);
    for (const value of values) store.put(value);
    await completed(tx);
  }

  async delete(key: IDBValidKey): Promise<void> {
    const tx = this.db.transaction(this.name, 'readwrite');
    tx.objectStore(this.name).delete(key);
    await completed(tx);
  }
}
