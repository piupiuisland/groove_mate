// SPDX-License-Identifier: GPL-2.0-only
/** The song library as the views see it: projects from IndexedDB, kept in a rune. */
import { projectsFromPlan, type ImportPlan } from '../core/bundle/import.ts';
import { ProjectLibrary } from '../core/storage/projects.ts';
import type { Project } from '../core/storage/project.ts';

class LibraryState {
  // Raw: projects are replaced whole, never changed in place, and must stay plain objects
  // (IndexedDB cannot store Svelte's reactive proxies).
  projects = $state.raw<Project[]>([]);
  loaded = $state(false);
  error = $state<string | null>(null);
  private db: Promise<ProjectLibrary> | undefined;

  private open(): Promise<ProjectLibrary> {
    this.db ??= ProjectLibrary.open();
    return this.db;
  }

  async refresh(): Promise<void> {
    try {
      this.projects = await (await this.open()).list();
      this.error = null;
    } catch (e) {
      this.error = `The song library could not be opened: ${(e as Error).message}`;
    } finally {
      this.loaded = true;
    }
  }

  async get(id: string): Promise<Project | undefined> {
    return (await this.open()).get(id);
  }

  /** Add the plan's records as new projects; returns them. */
  async import(plan: ImportPlan): Promise<Project[]> {
    const projects = await projectsFromPlan(plan);
    await (await this.open()).add(...projects);
    await this.refresh();
    return projects;
  }

  async save(project: Project): Promise<Project> {
    const saved = await (await this.open()).save(project);
    this.projects = this.projects.map((p) => (p.id === saved.id ? saved : p));
    return saved;
  }

  async remove(id: string): Promise<void> {
    await (await this.open()).delete(id);
    await this.refresh();
  }
}

export const library = new LibraryState();
