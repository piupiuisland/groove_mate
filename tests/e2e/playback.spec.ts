// SPDX-License-Identifier: GPL-2.0-only
// Phase 2: score playback in a real browser (the audio device is a fake one in headless runs).
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

/**
 * A bar lasts about 2.5 s here, plus the output's start-up. Not a fix for a slow start: a
 * check that times out prints why (expectBar).
 */
const BAR_WAIT = 10_000;

/**
 * Wait for the bar indicator to read `text`. If it doesn't, fail with what the audio side
 * says: the alert, the transport button and `grooveMateAudio()` (context state, clock,
 * latencies, stall counter), so a CI failure explains itself.
 */
async function expectBar(page: Page, text: string) {
  try {
    await expect(page.getByTestId('bar-indicator')).toHaveText(text, { timeout: BAR_WAIT });
  } catch (error) {
    const alerts = await page.getByRole('alert').allTextContents();
    const transport = await page.locator('.transport .play').getAttribute('aria-label');
    const audio = await page.evaluate(() =>
      (globalThis as { grooveMateAudio?: () => unknown }).grooveMateAudio?.(),
    );
    throw new Error(
      `${(error as Error).message}\n\nalerts: ${JSON.stringify(alerts)}\n` +
        `transport button: ${transport}\naudio: ${JSON.stringify(audio, null, 2)}`,
      { cause: error },
    );
  }
}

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

test('Play sounds the score: samples load, the bar advances, Pause and Stop', async ({ page }) => {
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
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expectBar(page, 'Bar 2 / 8');
  expect(samples.length).toBe(26);
  expect(samples.every((s) => s === 200)).toBe(true);

  // Space pauses where it is; Stop goes back to where Play started.
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(bar).not.toHaveText('Bar 1 / 8');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(bar).toHaveText('Bar 1 / 8');
  await expect(page.getByRole('button', { name: 'Stop' })).toBeDisabled();
  // The debug hook the failure messages use.
  const audio = await page.evaluate(() =>
    (globalThis as { grooveMateAudio?: () => Record<string, unknown> }).grooveMateAudio?.(),
  );
  expect(audio).toMatchObject({ status: 'stopped', contextState: 'running', clockMoved: true });
  expect(audio?.['samples']).toMatch(/^(ogg|mp3), 26 loaded$/);
  expect(problems).toEqual([]);
});

test('clicking a bar starts playback there; Space pauses even on a checkbox', async ({ page }) => {
  await openExample(page, 'song-structure'); // 96 BPM: a 4/4 bar every 2.5 s
  const bar = page.getByTestId('bar-indicator');
  // Every part starts a line: the second line is the Verse, bar 3 (the Intro has 2 bars).
  const line = page.getByTestId('score-line').nth(1);
  const box = (await line.boundingBox())!;
  await line.click({ position: { x: box.width * 0.2, y: box.height / 2 } });
  await expect(bar).toHaveText('Bar 3 / 15');
  await expect(line.getByTestId('current-bar')).toHaveCount(1);

  // Focus a checkbox, as a click on it leaves it: Space must still play and pause.
  const click = page.getByRole('checkbox', { name: 'Click' });
  await click.focus();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(click).toBeChecked();
  // Playback starts at bar 3 and moves on to bar 4, highlighted on the same line.
  await expect(bar).toHaveText('Bar 3 / 15');
  await expectBar(page, 'Bar 4 / 15');
  await expect(line.getByTestId('current-bar')).toHaveCount(1);
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(click).toBeChecked();
  // Paused at the bar heard; Space carries on from there.
  await expect(bar).toHaveText(/Bar [4-5] \/ 15/);
  const paused = await bar.textContent();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(bar).toHaveText(paused!);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(bar).toHaveText('Bar 3 / 15');
});

test('speed, volumes and the D and M keys are kept with the song', async ({ page }) => {
  await openExample(page, 'basic-rock-beat');
  const speed = page.getByRole('combobox', { name: 'Speed' });
  await expect(speed).toHaveValue('1');
  await speed.selectOption('0.75');
  // - (and numpad -) slows down by 1%, + (also = and numpad +) speeds up.
  await page.keyboard.press('-');
  await page.keyboard.press('NumpadSubtract');
  await expect(speed.locator('option:checked')).toHaveText('73%');
  await page.keyboard.press('=');
  await expect(speed.locator('option:checked')).toHaveText('74%');
  await page.getByRole('button', { name: 'Faster' }).click();
  await expect(speed.locator('option:checked')).toHaveText('75%');
  await page.keyboard.press('NumpadAdd');
  await expect(speed.locator('option:checked')).toHaveText('76%');
  // 100% at most on screen.
  await speed.selectOption('1');
  await page.keyboard.press('+');
  await expect(speed).toHaveValue('1');
  await speed.selectOption('0.6');

  await page.keyboard.press('d');
  await expect(page.getByRole('checkbox', { name: 'Drums' })).not.toBeChecked();
  await page.keyboard.press('m');
  await expect(page.getByRole('checkbox', { name: 'Click' })).not.toBeChecked();
  await page.keyboard.press('M');
  await expect(page.getByRole('checkbox', { name: 'Click' })).toBeChecked();

  await page.getByText('Mix').click();
  const drums = page.getByRole('slider', { name: 'Drums volume' });
  await drums.fill('35');
  await expect(page.locator('.mix-panel')).toContainText('35%');
  // No recording: no Song volume.
  await expect(page.getByRole('slider', { name: 'Song volume' })).toHaveCount(0);

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('groove-mate');
            open.onsuccess = () => {
              const get = open.result.transaction('projects').objectStore('projects').getAll();
              get.onsuccess = () => {
                const [p] = get.result as {
                  practice: { mixer: { drums: number }; playbackRate: number };
                }[];
                resolve([p?.practice.playbackRate, p?.practice.mixer.drums]);
                open.result.close();
              };
            };
          }),
      ),
    )
    .toEqual([0.6, 0.35]);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Speed' })).toHaveValue('0.6');
  await expect(page.getByRole('checkbox', { name: 'Drums' })).not.toBeChecked();
  const audio = await page.evaluate(
    () =>
      (globalThis as { grooveMateAudio?: () => Record<string, unknown> }).grooveMateAudio?.() ?? {},
  );
  expect(audio['rate']).toBe(0.6);
});

test('a loop: Shift+click its last bar, a count-in, L to stop looping; kept with the song', async ({
  page,
}) => {
  await openExample(page, 'song-structure'); // 96 BPM: a 4/4 bar every 2.5 s
  const bar = page.getByTestId('bar-indicator');
  const loop = page.getByRole('button', { name: /^Loop/ });
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  // A gap picked before there is a loop is kept for it, and starts none.
  await page.getByText('Loop options').click();
  await page.getByRole('combobox', { name: 'Gap between passes' }).selectOption('1');
  await expect(loop).toHaveText(/^Loop$/);
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await page.getByText('Loop options').click();
  // Bar 3 (the Verse's first), then Shift+click further along the same line.
  const line = page.getByTestId('score-line').nth(1);
  const box = (await line.boundingBox())!;
  await line.click({ position: { x: box.width * 0.2, y: box.height / 2 } });
  await expect(bar).toHaveText('Bar 3 / 15');
  await line.click({ position: { x: box.width * 0.5, y: box.height / 2 }, modifiers: ['Shift'] });
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await expect(loop).toHaveText(/^Loop\s3–[4-6]$/);
  // The "to" field in played bar numbers: bars 3–4.
  await page.getByText('Loop options').click();
  const to = page.getByRole('spinbutton', { name: 'Loop to bar' });
  await to.fill('4');
  await to.press('Enter');
  await expect(loop).toHaveText(/^Loop\s3–4$/);
  await expect(line.getByTestId('loop-bar')).toHaveCount(2);
  await expect(page.getByRole('combobox', { name: 'Gap between passes' })).toHaveValue('1');
  await expect(page.getByRole('combobox', { name: 'Count-in' })).toHaveValue('1');
  await page.getByText('Loop options').click();

  // Play: a bar of count-in, bars 3 and 4, then bar 3 again.
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(bar).toHaveText(/^Count-in [1-4]$/);
  await expectBar(page, 'Bar 3 / 15');
  await expectBar(page, 'Bar 4 / 15');
  await expectBar(page, 'Bar 3 / 15');
  // L: the loop off (kept, dashed); the song plays on past bar 4.
  await page.keyboard.press('l');
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await expect(line.locator('.loop.off')).toHaveCount(2);
  await expectBar(page, 'Bar 5 / 15');
  await page.getByRole('button', { name: 'Stop' }).click();

  await page.getByText('Loop options').click();
  await page.getByRole('combobox', { name: 'Count-in' }).selectOption('0');
  await page.getByRole('combobox', { name: 'Gap between passes' }).selectOption('2');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const open = indexedDB.open('groove-mate');
            open.onsuccess = () => {
              const get = open.result.transaction('projects').objectStore('projects').getAll();
              get.onsuccess = () => {
                const [p] = get.result as {
                  practice: { loop: { gapSec: number }; countIn: { bars: number } };
                }[];
                resolve([p?.practice.loop.gapSec, p?.practice.countIn.bars]);
                open.result.close();
              };
            };
          }),
      ),
    )
    .toEqual([2, 0]);
  await page.reload();
  await expect(loop).toHaveText(/^Loop\s3–4$/);
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await page.getByText('Loop options').click();
  await expect(page.getByRole('combobox', { name: 'Count-in' })).toHaveValue('0');
  await expect(page.getByRole('combobox', { name: 'Gap between passes' })).toHaveValue('2');
  await expect(page.getByRole('spinbutton', { name: 'Loop from bar' })).toHaveValue('3');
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

test('a song on the 1/48 grid (triplets mixed with straight notes) renders and plays', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => void (m.type() === 'error' && problems.push(m.text())));

  await openExample(page, 'mixed-triplets'); // 90 BPM: a 4/4 bar every 2.7 s
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 1 / 8');
  await expect(page.getByTestId('score-line').first().locator('svg').first()).toBeVisible();

  await page.getByRole('button', { name: 'Play' }).click();
  await expectBar(page, 'Bar 2 / 8');
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(problems).toEqual([]);
});
