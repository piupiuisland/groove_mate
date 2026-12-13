// SPDX-License-Identifier: GPL-2.0-only
/** Hash routes (ARCHITECTURE §3): `#/` the library, `#/song/<id>` a song's score. */

export type Route = { name: 'library' } | { name: 'song'; id: string };

export function parseRoute(hash: string): Route {
  const match = /^#\/song\/([^/?#]+)$/.exec(hash);
  if (!match) return { name: 'library' };
  try {
    return { name: 'song', id: decodeURIComponent(match[1]!) };
  } catch {
    return { name: 'library' }; // a malformed escape ("#/song/%E0"): never a blank page
  }
}

export const songHref = (id: string): string => `#/song/${encodeURIComponent(id)}`;
