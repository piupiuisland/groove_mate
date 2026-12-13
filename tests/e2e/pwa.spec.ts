// SPDX-License-Identifier: GPL-2.0-only
/**
 * PWA behaviour against a production build with service workers enabled (ARCHITECTURE §12).
 * Each test serves its own copy of dist/, so it can change files on disk to simulate a deploy.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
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

test('reloads with the network off after the first visit', async ({ page, context }) => {
  await openControlled(page);
  await expect(page.getByTestId('update-banner')).toHaveCount(0);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My Songs' })).toBeVisible();
  await expect(page).toHaveTitle('Groove Mate');
});

test('a new deploy shows the update prompt, and Reload switches to it', async ({ page }) => {
  await openControlled(page);
  await page.evaluate(() => {
    (window as unknown as { beforeUpdate: boolean }).beforeUpdate = true;
  });

  // "Deploy" a new version: any byte change to sw.js is a new worker.
  const swPath = join(dir, 'sw.js');
  writeFileSync(swPath, `${readFileSync(swPath, 'utf8')}\n// next deploy\n`);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  });

  const banner = page.getByTestId('update-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('new version');

  const reloaded = page.waitForEvent('load', { timeout: 10_000 });
  await banner.getByRole('button', { name: 'Reload' }).click();
  await reloaded;

  // A fresh page (the marker is gone), controlled by the new worker, with no prompt left.
  expect(
    await page.evaluate(() => (window as unknown as { beforeUpdate?: boolean }).beforeUpdate),
  ).toBeUndefined();
  await expect(page.getByRole('heading', { name: 'My Songs' })).toBeVisible();
  await expect(page.getByTestId('update-banner')).toHaveCount(0);
});
