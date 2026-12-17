// SPDX-License-Identifier: GPL-2.0-only
// Which songs the library shows: All, Favorites, Recently played, a folder, a search.
import { describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/storage/project.ts';
import { cardsOf, filterSongs, foldersOf, type SongFilter } from '../../src/ui/library/filter.ts';
import { windowTitle } from '../../src/ui/windowTitle.svelte.ts';

const song = (id: string, fields: Partial<Project> = {}): Project =>
  ({
    id,
    title: id,
    artist: '',
    arrangement: '',
    folder: null,
    favorite: false,
    lastPlayedAt: null,
    ...fields,
  }) as Project;

const songs = [
  song('Back in Black', { artist: 'AC/DC', folder: 'Rock', favorite: true, lastPlayedAt: 10 }),
  song('Billie Jean', { artist: 'Michael Jackson', folder: 'Pop', lastPlayedAt: 30 }),
  song('Café groove', { arrangement: "Teacher's version" }),
  song('Highway to Hell', { artist: 'AC/DC', folder: 'Rock' }),
];
const ids = (filter: Partial<SongFilter>) =>
  filterSongs(songs, { shelf: 'all', folder: null, search: '', ...filter }).map((p) => p.id);

describe('library filter', () => {
  it('shows every song, as listed', () => {
    expect(ids({})).toEqual(songs.map((p) => p.id));
  });

  it('Favorites and Recently played (last played first)', () => {
    expect(ids({ shelf: 'favorites' })).toEqual(['Back in Black']);
    expect(ids({ shelf: 'recent' })).toEqual(['Billie Jean', 'Back in Black']);
  });

  it('a folder', () => {
    expect(ids({ folder: 'Rock' })).toEqual(['Back in Black', 'Highway to Hell']);
    expect(ids({ folder: 'Rock', shelf: 'recent' })).toEqual(['Back in Black']);
  });

  it('search: every word, in title, artist, arrangement or folder, any case or accent', () => {
    expect(ids({ search: 'ac/dc' })).toEqual(['Back in Black', 'Highway to Hell']);
    expect(ids({ search: '  hell   ac/dc ' })).toEqual(['Highway to Hell']);
    expect(ids({ search: 'cafe' })).toEqual(['Café groove']);
    expect(ids({ search: 'teacher' })).toEqual(['Café groove']);
    expect(ids({ search: 'pop' })).toEqual(['Billie Jean']);
    expect(ids({ search: 'jazz' })).toEqual([]);
  });

  it('lists the folders in use by name', () => {
    expect(foldersOf(songs)).toEqual(['Pop', 'Rock']);
  });
});

describe('window title', () => {
  it('names the song, then the app', () => {
    expect(windowTitle()).toBe('Groove Mate');
    expect(windowTitle('Billie Jean')).toBe('Billie Jean · Groove Mate');
    expect(windowTitle('Billie Jean', 'Setup')).toBe('Billie Jean · Setup · Groove Mate');
    expect(windowTitle(undefined, null)).toBe('Groove Mate');
  });
});

describe('song cards (levels, Phase 6)', () => {
  const lvl = (id: string, level: 1 | 2 | 3, fields: Partial<Project> = {}) =>
    song(id, { group: { id: 'g', level }, ...fields });
  const easy = lvl('Easy', 1);
  const hard = lvl('Hard', 3, { favorite: true });
  const alone = song('Alone');

  it('one card a song, its levels together, where its first level shown is', () => {
    const all = [alone, hard, easy];
    const cards = cardsOf(all, all);
    expect(cards.map((c) => c.key)).toEqual(['Alone', 'group:g']);
    expect(cards[0]).toEqual({ key: 'Alone', levels: { 1: alone }, first: 1 });
    expect(cards[1]).toEqual({ key: 'group:g', levels: { 1: easy, 3: hard }, first: 3 });
  });

  it('a filter that shows one level still brings the others', () => {
    const all = [alone, hard, easy];
    const shown = filterSongs(all, { shelf: 'favorites', folder: null, search: '' });
    expect(cardsOf(shown, all)).toEqual([
      { key: 'group:g', levels: { 1: easy, 3: hard }, first: 3 },
    ]);
  });

  it('a level whose place is taken gets its own card', () => {
    const other = lvl('Other', 1);
    const cards = cardsOf([easy, other], [easy, other]);
    expect(cards.map((c) => c.key)).toEqual(['group:g', 'Other']);
  });
});
