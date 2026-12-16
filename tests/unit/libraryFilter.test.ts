// SPDX-License-Identifier: GPL-2.0-only
// Which songs the library shows: All, Favorites, Recently played, a folder, a search.
import { describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/storage/project.ts';
import { filterSongs, foldersOf, type SongFilter } from '../../src/ui/library/filter.ts';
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
