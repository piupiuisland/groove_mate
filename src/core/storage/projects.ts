// SPDX-License-Identifier: GPL-2.0-only
/** The project library in IndexedDB. Objects are migrated lazily on read (DATA_FORMAT §5). */
import { openDatabase, Store, type OpenOptions } from './db.ts';
import { defaultPracticeSettings, type Project } from './project.ts';

export class ProjectLibrary {
  private readonly projects: Store<Project>;

  constructor(db: IDBDatabase) {
    this.projects = new Store<Project>(db, 'projects');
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

  /** Remove a project (recordings and sync data arrive in Phase 2 and go with it). */
  delete(id: string): Promise<void> {
    return this.projects.delete(id);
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
