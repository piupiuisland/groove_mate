// SPDX-License-Identifier: GPL-2.0-only
/**
 * Hash routes (ARCHITECTURE §3): `#/` the library, `#/song/<id>` a song's score,
 * `#/song/<id>/setup` its setup (score, audio track, sync).
 */

export type Route =
  { name: 'library' } | { name: 'song'; id: string } | { name: 'setup'; id: string };

export function parseRoute(hash: string): Route {
  const match = /^#\/song\/([^/?#]+)(\/setup)?$/.exec(hash);
  if (!match) return { name: 'library' };
  try {
    const id = decodeURIComponent(match[1]!);
    return match[2] ? { name: 'setup', id } : { name: 'song', id };
  } catch {
    return { name: 'library' }; // a malformed escape ("#/song/%E0"): never a blank page
  }
}

export const songHref = (id: string): string => `#/song/${encodeURIComponent(id)}`;
export const setupHref = (id: string): string => `${songHref(id)}/setup`;
