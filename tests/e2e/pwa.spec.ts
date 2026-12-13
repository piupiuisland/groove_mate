// SPDX-License-Identifier: GPL-2.0-only
/**
 * PWA behaviour against a production build with service workers enabled (ARCHITECTURE §12).
 * Each test serves its own copy of dist/, so it can deploy a new version on disk.
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { deployNewVersion } from './deploy.ts';
import { expect, test } from './fixtures.ts';
import { startStaticServer, type StaticServer } from './static-server.ts';

test.use({ serviceWorkers: 'allow' });

let dir: string;
let server: StaticServer;

test.beforeEach(async ({ browserName }) => {
  test.skip(browserName !== 'chromium', 'PWA behaviour is tested in Chromium');
  dir = mkdtempSync(join(tmpdir(), 'gm-pwa-'));
  cpSync('dist', dir, { recursive: true });
  server = await startStaticServer(dir);
});

test.afterEach(async () => {
  await server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function openControlled(page: Page) {
  await page.goto(server.url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

async function checkForUpdate(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });
}

const heading = (page: Page) => page.getByRole('heading', { name: 'My Songs' });

test('reloads with the network off after the first visit', async ({ page, context }) => {
  await openControlled(page);
  await expect(page.getByTestId('update-banner')).toHaveCount(0);

  await context.setOffline(true);
  await page.reload();
  await expect(heading(page)).toBeVisible();
  await expect(page).toHaveTitle('Groove Mate');
});

test('still opens offline after a new deploy was seen online but not yet accepted', async ({
  page,
  context,
}) => {
  await openControlled(page);

  // New version deployed; the user reloads online (old worker still in charge, new one waiting).
  deployNewVersion(dir);
  await checkForUpdate(page);
  await expect(page.getByTestId('update-banner')).toBeVisible();
  await page.reload();
  await expect(heading(page)).toBeVisible();

  // Then the network goes away before the user accepts the update.
  await context.setOffline(true);
  await page.reload();
  await expect(heading(page)).toBeVisible();
});

test('a new deploy shows the update prompt, and Reload switches to it', async ({ page }) => {
  await openControlled(page);
  await page.evaluate(() => {
    (window as unknown as { beforeUpdate: boolean }).beforeUpdate = true;
  });

  deployNewVersion(dir);
  await checkForUpdate(page);

  const banner = page.getByTestId('update-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('new version');

  const reloaded = page.waitForEvent('load', { timeout: 10_000 });
  await banner.getByRole('button', { name: 'Reload' }).click();
  await reloaded;

  // A fresh page (the marker is gone), now running the new version, with no prompt left.
  expect(
    await page.evaluate(() => (window as unknown as { beforeUpdate?: boolean }).beforeUpdate),
  ).toBeUndefined();
  await expect(heading(page)).toBeVisible();
  await expect(page.getByTestId('update-banner')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      [...document.scripts].some((s) => s.src.includes('index-nextdeploy.js')),
    ),
  ).toBe(true);
});
