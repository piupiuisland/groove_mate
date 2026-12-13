// SPDX-License-Identifier: GPL-2.0-only
/** Hash routes (ARCHITECTURE §3): `#/` the library, `#/song/<id>` a song's score. */

import { parseRoute, type Route } from './routes';

export { setupHref, songHref } from './routes';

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
