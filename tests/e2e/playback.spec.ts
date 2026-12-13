// SPDX-License-Identifier: GPL-2.0-only
// Phase 2: score playback in a real browser (the audio device is a fake one in headless runs).
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

/**
 * A bar lasts about 2.5 s here; starting the audio (decoding, the output's latency) takes
 * longer on a busy CI runner. A clock that doesn't run fails sooner: the app reports it.
 */
const BAR_WAIT = 10_000;

async function openExample(page: Page, name: string) {
  await page.goto('./');
  await page.getByTestId('import-file').setInputFiles(`examples/${name}.json`);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Import/ })
    .click();
  await page.locator('.card').getByRole('button', { name: 'Open' }).click();
  await expect(page.getByTestId('score-line').first()).toBeVisible();
}

test('Play sounds the score: samples load, the bar advances, Stop stops', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => void (m.type() === 'error' && problems.push(m.text())));
  const samples: number[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/samples/')) samples.push(r.status());
  });

  await openExample(page, 'basic-rock-beat'); // 100 BPM: a 4/4 bar every 2.4 s
  const bar = page.getByTestId('bar-indicator');
  await expect(bar).toHaveText('Bar 1 / 8');
  await expect(page.getByTestId('current-bar')).toHaveCount(1);

  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(bar).toHaveText('Bar 2 / 8', { timeout: BAR_WAIT });
  expect(samples.length).toBe(26);
  expect(samples.every((s) => s === 200)).toBe(true);

  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  // Stopped: back to where Play started.
  await expect(bar).toHaveText('Bar 1 / 8');
  expect(problems).toEqual([]);
});

test('clicking a bar starts playback there; Space stops even on a checkbox', async ({ page }) => {
  await openExample(page, 'song-structure'); // 96 BPM: a 4/4 bar every 2.5 s
  const bar = page.getByTestId('bar-indicator');
  // Every part starts a line: the second line is the Verse, bar 3 (the Intro has 2 bars).
  const line = page.getByTestId('score-line').nth(1);
  const box = (await line.boundingBox())!;
  await line.click({ position: { x: box.width * 0.2, y: box.height / 2 } });
  await expect(bar).toHaveText('Bar 3 / 15');
  await expect(line.getByTestId('current-bar')).toHaveCount(1);

  // Focus a checkbox, as a click on it leaves it: Space must still play and stop.
  const click = page.getByRole('checkbox', { name: 'Click' });
  await click.focus();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(click).toBeChecked();
  // Playback starts at bar 3 and moves on to bar 4, highlighted on the same line.
  await expect(bar).toHaveText('Bar 3 / 15');
  await expect(bar).toHaveText('Bar 4 / 15', { timeout: BAR_WAIT });
  await expect(line.getByTestId('current-bar')).toHaveCount(1);
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(click).toBeChecked();
  await expect(bar).toHaveText('Bar 3 / 15');
});

test('mute settings are kept with the song', async ({ page }) => {
  await openExample(page, 'basic-rock-beat');
  const click = page.getByRole('checkbox', { name: 'Click' });
  await click.uncheck();
  // Saved to IndexedDB before the reload.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('groove-mate');
            open.onsuccess = () => {
              const get = open.result.transaction('projects').objectStore('projects').getAll();
              get.onsuccess = () => {
                resolve(
                  (get.result as { practice: { metronome: boolean } }[])[0]?.practice.metronome,
                );
                open.result.close();
              };
            };
          }),
      ),
    )
    .toBe(false);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Click' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Drums' })).toBeChecked();
});
