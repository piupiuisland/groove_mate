// SPDX-License-Identifier: GPL-2.0-only
// Phase 2B: a song's recording (add, waveform, play along, remove) in a real browser.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { clickTrack, expectPlayhead, openExample } from './helpers.ts';

const TAKE = { name: 'take-1.wav', mimeType: 'audio/wav', buffer: clickTrack(30, 100) };

async function addTake(page: Page) {
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page).toHaveURL(/#\/song\/[^/]+\/setup$/);
  await page.getByTestId('audio-file').setInputFiles(TAKE);
  await expect(page.getByTestId('recording-info')).toContainText('take-1.wav');
}

const recordingCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('groove-mate');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['recordings', 'audio', 'peaks', 'syncMaps']);
          const counts = ['recordings', 'audio', 'peaks', 'syncMaps'].map((s) =>
            tx.objectStore(s).count(),
          );
          tx.oncomplete = () => {
            db.close();
            resolve(counts.reduce((sum, c) => sum + (c.result as number), 0));
          };
        };
      }),
  );

test('a recording is added on Setup, kept, drawn with the bars and played', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('Signalsmith')) problems.push(m.text());
  });

  await openExample(page, 'basic-rock-beat'); // 100 BPM, 8 bars
  await addTake(page);
  const info = page.getByTestId('recording-info');
  await expect(info).toContainText('0:30');
  await expect(info).toContainText('mono');
  await expect(page.getByTestId('waveform')).toBeVisible();
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0:00.000, 100 beats');

  // Kept on this device.
  await page.reload();
  await expect(info).toContainText('take-1.wav');
  expect(await recordingCount(page)).toBe(4);

  // Setup's Play plays the recording; the playhead follows it.
  await page.getByRole('button', { name: 'Play' }).click();
  const playhead = page.getByTestId('playhead');
  await expectPlayhead(page);
  const audio = await page.evaluate(
    () =>
      (globalThis as { grooveMateAudio?: () => Record<string, unknown> }).grooveMateAudio?.() ?? {},
  );
  expect(audio['recording']).toMatch(/^stretch, /); // Signalsmith, not the fallback
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(playhead).toHaveCount(0);

  // In practice the song now plays the recording instead of the drums.
  await page.getByRole('link', { name: '← Score' }).click();
  await expect(page.getByRole('checkbox', { name: 'Recording' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Drums' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 2 / 2 · 1/4', {
    timeout: 10_000,
  });
  await page.getByRole('button', { name: 'Stop' }).click();
  expect(problems).toEqual([]);
});

test('removing a recording, or its song, removes everything stored for it', async ({ page }) => {
  await openExample(page, 'basic-rock-beat');
  await addTake(page);
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Remove recording' }).click();
  await expect(page.getByTestId('audio-file')).toBeAttached();
  expect(await recordingCount(page)).toBe(0);

  await page.getByTestId('audio-file').setInputFiles(TAKE);
  await expect(page.getByTestId('recording-info')).toBeVisible();
  expect(await recordingCount(page)).toBe(4);
  await page.goto('./');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: /^Delete / }).click();
  await expect(page.locator('.card')).toHaveCount(0);
  expect(await recordingCount(page)).toBe(0);
});

test('above 100% with a recording: drums and click only, the Recording tick box struck through', async ({
  page,
}) => {
  await openExample(page, 'basic-rock-beat');
  await addTake(page);
  await page.getByRole('link', { name: '← Score' }).click();
  const speed = page.getByRole('combobox', { name: 'Speed' });
  // Silent above 100%: the Recording tick box says so, struck through (the toolbar's width
  // stays the same).
  const toggle = page.getByTestId('recording-toggle');
  await expect(toggle).not.toHaveClass(/silenced/);
  await speed.selectOption('1.25');
  await expect(toggle).toHaveClass(/silenced/);
  await expect(toggle).toHaveAttribute('title', /recording is silent/);
  await expect(page.getByRole('checkbox', { name: 'Drums' })).not.toBeChecked(); // as set
  await speed.selectOption('1.5');
  await expect(page.getByRole('button', { name: 'Faster' })).toBeDisabled();
  await page.getByRole('button', { name: 'Slower' }).click();
  await expect(speed).toHaveValue('1.49');
  await expect(toggle).toHaveClass(/silenced/);
  await speed.selectOption('1');
  await expect(toggle).not.toHaveClass(/silenced/);
  // The trainer can aim past 100%, and says what that means here.
  await page.getByText('Trainer', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Trainer up to' }).selectOption('1.2');
  await expect(page.locator('.options-panel .hint')).toContainText(
    'Above 100% the recording is silent: drums and click only.',
  );
  // Score only: nothing silenced.
  await page.getByRole('checkbox', { name: 'Recording' }).uncheck();
  await speed.selectOption('1.25');
  await expect(toggle).not.toHaveClass(/silenced/);
});

test('a file the browser cannot play is refused with a message', async ({ page }) => {
  await openExample(page, 'basic-rock-beat');
  await page.getByRole('link', { name: 'Setup' }).click();
  await page
    .getByTestId('audio-file')
    .setInputFiles({ name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio') });
  await expect(page.getByRole('status')).toContainText('notes.mp3');
  await expect(page.getByTestId('recording-info')).toHaveCount(0);
});
