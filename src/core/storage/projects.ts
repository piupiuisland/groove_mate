// SPDX-License-Identifier: GPL-2.0-only
/** The project library in IndexedDB. Objects are migrated lazily on read (DATA_FORMAT §5). */
import { openDatabase, Store } from './db.ts';
import { defaultPracticeSettings, type Project } from './project.ts';

export class ProjectLibrary {
  private readonly projects: Store<Project>;

  constructor(db: IDBDatabase) {
    this.projects = new Store<Project>(db, 'projects');
  }

  static async open(factory?: IDBFactory, name?: string): Promise<ProjectLibrary> {
    return new ProjectLibrary(await openDatabase(factory, name));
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

  /** Save changes, stamping updatedAt. */
  async save(project: Project, now = Date.now()): Promise<Project> {
    const saved = { ...project, updatedAt: now };
    await this.projects.put(saved);
    return saved;
  }

  /** Remove a project (recordings and sync data arrive in Phase 2 and go with it). */
  delete(id: string): Promise<void> {
    return this.projects.delete(id);
  }
}

/** Fill in settings added after a project was stored. */
function migrate(project: Project): Project {
  return { ...project, practice: { ...defaultPracticeSettings(), ...project.practice } };
}
