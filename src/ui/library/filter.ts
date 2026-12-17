// SPDX-License-Identifier: GPL-2.0-only
/** Which songs the library shows (PLAN §3): All, Favorites or Recently played, a folder, a search. */
import type { Level, Project } from '../../core/storage/project.ts';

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

/** A song card: a song on its own (as level 1), or the levels of one song (Phase 6). */
export interface SongCard {
  key: string;
  levels: Partial<Record<Level, Project>>;
  /** The level to show first: the first of the song's shown (the order of the list). */
  first: Level;
}

/**
 * The cards for the songs shown: one per song, its levels together (all of them, also those
 * the filter left out), in the order of their first level shown. A level whose place is
 * taken (two level 2s of one song) gets its own card.
 */
export function cardsOf(shown: Project[], all: Project[]): SongCard[] {
  const cards: SongCard[] = [];
  const byGroup = new Map<string, SongCard>();
  for (const p of all) {
    if (!p.group) continue;
    let card = byGroup.get(p.group.id);
    if (!card) {
      card = { key: `group:${p.group.id}`, levels: {}, first: p.group.level };
      byGroup.set(p.group.id, card);
    }
    if (!card.levels[p.group.level]) card.levels[p.group.level] = p;
  }
  const placed = new Set<string>();
  for (const p of shown) {
    const card = p.group && byGroup.get(p.group.id);
    if (card && card.levels[p.group!.level] === p) {
      if (placed.has(card.key)) continue;
      placed.add(card.key);
      cards.push({ ...card, first: p.group!.level });
    } else {
      cards.push({ key: p.id, levels: { [p.group?.level ?? 1]: p }, first: p.group?.level ?? 1 });
    }
  }
  return cards;
}
