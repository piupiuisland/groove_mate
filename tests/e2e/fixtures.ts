// SPDX-License-Identifier: GPL-2.0-only
/**
 * Shared Playwright fixtures. Every spec imports `test`/`expect` from here, so every test is
 * hermetic: requests to any origin other than the local test server are aborted.
 */
import { test as base, expect } from '@playwright/test';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route(
      // Network requests only: WebKit also routes blob: URLs (Signalsmith's worklet module).
      (url) => /^(https?|wss?):$/.test(url.protocol) && !LOCAL_HOSTS.has(url.hostname),
      (route) => route.abort('blockedbyclient'),
    );
    await use(context);
  },
});

export { expect };
