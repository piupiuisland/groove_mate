// SPDX-License-Identifier: GPL-2.0-only
// Phase 2B: a song's recording (add, waveform, play along, remove) in a real browser.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

/** A mono 16-bit WAV: a short click on every beat at `bpm`, starting at 0 s. */
function clickTrack(seconds: number, bpm: number, rate = 44100): Buffer {
  const frames = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + frames * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  const beat = (60 / bpm) * rate;
  for (let start = 0; start < frames; start += beat) {
    for (let i = 0; i < 400 && start + i < frames; i++) {
      const sample = Math.sin((2 * Math.PI * 1000 * i) / rate) * (1 - i / 400) * 0.8;
      wav.writeInt16LE(Math.round(sample * 32767), 44 + 2 * (Math.floor(start) + i));
    }
  }
  return wav;
}

const TAKE = { name: 'take-1.wav', mimeType: 'audio/wav', buffer: clickTrack(30, 100) };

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
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0.00 s, 100 beats');

  // Kept on this device.
  await page.reload();
  await expect(info).toContainText('take-1.wav');
  expect(await recordingCount(page)).toBe(4);

  // Setup's Play plays the recording; the playhead follows it.
  await page.getByRole('button', { name: 'Play' }).click();
  const playhead = page.getByTestId('playhead');
  await expect(playhead).toBeVisible({ timeout: 10_000 });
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
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 2 / 8', { timeout: 10_000 });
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

test('a file the browser cannot play is refused with a message', async ({ page }) => {
  await openExample(page, 'basic-rock-beat');
  await page.getByRole('link', { name: 'Setup' }).click();
  await page
    .getByTestId('audio-file')
    .setInputFiles({ name: 'notes.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio') });
  await expect(page.getByRole('status')).toContainText('notes.mp3');
  await expect(page.getByTestId('recording-info')).toHaveCount(0);
});
