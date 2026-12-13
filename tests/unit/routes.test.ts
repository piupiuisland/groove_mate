// SPDX-License-Identifier: GPL-2.0-only
// Hash routes: every hash gives a route, never an exception.
import { describe, expect, it } from 'vitest';
import { parseRoute, songHref } from '../../src/ui/routes.ts';

describe('routes', () => {
  it('reads the library and song routes', () => {
    expect(parseRoute('')).toEqual({ name: 'library' });
    expect(parseRoute('#/')).toEqual({ name: 'library' });
    expect(parseRoute('#/song/abc-1')).toEqual({ name: 'song', id: 'abc-1' });
    expect(parseRoute('#/song/')).toEqual({ name: 'library' });
    expect(parseRoute('#/elsewhere')).toEqual({ name: 'library' });
  });

  it('round-trips ids through songHref', () => {
    for (const id of ['plain', 'a b/c?d#e', 'ü%']) {
      expect(parseRoute(songHref(id))).toEqual({ name: 'song', id });
    }
  });

  it('falls back to the library on a malformed escape', () => {
    expect(parseRoute('#/song/%E0')).toEqual({ name: 'library' });
    expect(parseRoute('#/song/%')).toEqual({ name: 'library' });
  });
});
