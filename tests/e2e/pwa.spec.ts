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
import { clickTrack, expectPlayhead } from './helpers.ts';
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

test('with the network off from the first reload: import, setup, practice and Stage all work', async ({
  page,
  context,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('requestfailed', (r) => problems.push(`failed: ${r.url()}`));
  /** The drum sounds and the notation engine, and whether the offline cache served them. */
  const loaded: { url: string; cached: boolean }[] = [];
  page.on('response', (r) => {
    if (/\/samples\/|abc2svg|Signalsmith/.test(r.url())) {
      loaded.push({ url: r.url(), cached: r.fromServiceWorker() });
    }
  });
  // Online only long enough for the app to be installed: no song, score or sound loaded yet.
  await openControlled(page);
  await context.setOffline(true);
  await page.reload();
  await expect(heading(page)).toBeVisible();

  // Import: a Song JSON, opened at once (its score needs abc2svg, never loaded online).
  await page.getByTestId('import-file').setInputFiles('examples/basic-rock-beat.json');
  await page.getByRole('dialog').getByRole('button', { name: 'Import 1 song' }).click();
  await page.locator('.card').getByRole('button', { name: 'Open' }).click();
  await expect(page.getByTestId('score-line').first()).toBeVisible();

  // Practice without audio: the drum sounds come from the cache.
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 2 / 2 · 1/4', {
    timeout: 10_000,
  });
  await page.getByRole('button', { name: 'Stop' }).click();

  // Setup: a recording added, its waveform drawn (a worker), played.
  await page.getByRole('link', { name: 'Setup' }).click();
  await page
    .getByTestId('audio-file')
    .setInputFiles({ name: 'take-1.wav', mimeType: 'audio/wav', buffer: clickTrack(30, 100) });
  await expect(page.getByTestId('waveform')).toBeVisible();
  await page.getByRole('button', { name: 'Play' }).click();
  await expectPlayhead(page);
  await page.getByRole('button', { name: 'Stop' }).click();

  // Still there after a reload with no network: the song and its audio are on the device.
  await page.reload();
  await expect(page.getByTestId('recording-info')).toContainText('take-1.wav');
  await page.getByRole('link', { name: '← Score' }).click();
  await expect(page.getByRole('checkbox', { name: 'Recording' })).toBeChecked();

  // Stage, playing the recording (the time stretcher is loaded from the cache too).
  await page.keyboard.press('f');
  await expect(page.getByTestId('stage-bar')).toBeVisible();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 2 / 2 · 1/4', {
    timeout: 10_000,
  });
  const audio = await page.evaluate(
    () =>
      (globalThis as { grooveMateAudio?: () => Record<string, unknown> }).grooveMateAudio?.() ?? {},
  );
  expect(audio['recording']).toMatch(/^stretch, /);
  await page.keyboard.press(' ');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('stage-bar')).toHaveCount(0);
  expect(problems).toEqual([]);
  expect(loaded.some((r) => r.url.includes('/samples/'))).toBe(true);
  expect(loaded.some((r) => r.url.includes('abc2svg'))).toBe(true);
  expect(loaded.filter((r) => !r.cached)).toEqual([]);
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
