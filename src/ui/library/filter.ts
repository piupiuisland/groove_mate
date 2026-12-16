// SPDX-License-Identifier: GPL-2.0-only
/** Which songs the library shows (PLAN §3): All, Favorites or Recently played, a folder, a search. */
import type { Project } from '../../core/storage/project.ts';

export type Shelf = 'all' | 'favorites' | 'recent';

export interface SongFilter {
  shelf: Shelf;
  /** A folder's name; null for every folder. */
  folder: string | null;
  /** Words to find in the title, artist, arrangement or folder (all of them, any case). */
  search: string;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** The songs to show, in order: as given, except Recently played (last played first). */
export function filterSongs(projects: Project[], filter: SongFilter): Project[] {
  const words = fold(filter.search).split(/\s+/).filter(Boolean);
  const shown = projects.filter((p) => {
    if (filter.shelf === 'favorites' && !p.favorite) return false;
    if (filter.shelf === 'recent' && p.lastPlayedAt === null) return false;
    if (filter.folder !== null && p.folder !== filter.folder) return false;
    const text = fold([p.title, p.artist, p.arrangement, p.folder ?? ''].join(' '));
    return words.every((w) => text.includes(w));
  });
  if (filter.shelf === 'recent') shown.sort((a, b) => b.lastPlayedAt! - a.lastPlayedAt!);
  return shown;
}

/** The folders songs are in, sorted by name. */
export function foldersOf(projects: Project[]): string[] {
  const names = new Set(projects.flatMap((p) => (p.folder ? [p.folder] : [])));
  return [...names].sort((a, b) => a.localeCompare(b));
}
