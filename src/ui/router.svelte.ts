// SPDX-License-Identifier: GPL-2.0-only
/** Hash routes (ARCHITECTURE §3): `#/` the library, `#/song/<id>` a song's score. */

export type Route = { name: 'library' } | { name: 'song'; id: string };

export function parseRoute(hash: string): Route {
  const match = /^#\/song\/([^/?#]+)$/.exec(hash);
  return match ? { name: 'song', id: decodeURIComponent(match[1]!) } : { name: 'library' };
}

export const songHref = (id: string): string => `#/song/${encodeURIComponent(id)}`;

class Router {
  route = $state<Route>(parseRoute(location.hash));

  constructor() {
    addEventListener('hashchange', () => {
      this.route = parseRoute(location.hash);
    });
  }

  go(hash: string): void {
    location.hash = hash;
  }
}

export const router = new Router();
