// SPDX-License-Identifier: GPL-2.0-only
// Phase 5B: files and backup. A song file with or without its audio, a whole-library backup
// and restore, Groove Studio export, opening a file with the installed app, the storage view.
import { readFileSync } from 'node:fs';
import type { Download, Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { clickTrack, openExample } from './helpers.ts';

// A take at 97.3 BPM whose bar 1 starts 1.234 s in.
const TAKE = { name: 'take.wav', mimeType: 'audio/wav', buffer: clickTrack(30, 97.3, 1.234) };
const SYNCED = 'Bar 1 at 0:01.234, 97.3 beats';

/** Basic Rock Beat with the take, synced: bar 1 at 1.234 s, 97.3 BPM. Back in the library. */
async function syncedSong(page: Page) {
  await openExample(page, 'basic-rock-beat');
  await page.getByRole('link', { name: 'Setup' }).click();
  await page.getByTestId('audio-file').setInputFiles(TAKE);
  for (const [id, value] of [
    ['bpm', '97.3'],
    ['first-downbeat', '1.234'],
  ] as const) {
    await page.getByTestId(id).fill(value);
    await page.getByTestId(id).press('Tab');
  }
  await expect(page.getByTestId('sync-info')).toContainText(SYNCED);
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');
  await page.goto('./');
  await expect(page.locator('.card')).toHaveCount(1);
}

/** Click a button that saves a file; the file's path and name. */
async function saved(page: Page, button: string): Promise<{ path: string; name: string }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('dialog').getByRole('button', { name: button }).click(),
  ]);
  // The name the app asked for. WebKit on Linux (CI) turns its spaces into underscores; the
  // status line checks the name itself.
  const name = download.suggestedFilename().replace(/_/g, ' ');
  return { path: await pathOf(download), name };
}
const pathOf = async (download: Download) => {
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  return path;
};

async function deleteSong(page: Page, title: string) {
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: `Delete ${title}` }).click();
  await expect(page.getByRole('button', { name: `Delete ${title}` })).toHaveCount(0);
}

async function expectSynced(page: Page, title: string) {
  await page
    .locator('.card', { hasText: title })
    .first()
    .getByRole('button', { name: 'Open' })
    .click();
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page.getByTestId('sync-info')).toContainText(SYNCED);
  await page.goto('./');
}

test('a song file with its audio: export, delete, import, and the sync is back', async ({
  page,
}) => {
  await syncedSong(page);
  await page.getByRole('button', { name: 'Export Basic Rock Beat as a file' }).click();
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('checkbox', { name: "Include the recording's audio" }),
  ).not.toBeChecked();
  await dialog.getByRole('checkbox', { name: "Include the recording's audio" }).check();
  const file = await saved(page, 'Save song file');
  expect(file.name).toBe('Basic Rock Beat.groovemate');
  await expect(page.getByRole('status')).toHaveText('Saved Basic Rock Beat.groovemate.');

  await deleteSong(page, 'Basic Rock Beat');
  await page.getByTestId('import-file').setInputFiles(file.path);
  await expect(dialog).toContainText('1 song to import');
  await expect(dialog.getByTestId('import-recording')).toContainText(
    'Recording “take.wav”, 0:30, with its sync. Its audio is in the file.',
  );
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.getByRole('status')).toHaveText('Imported “Basic Rock Beat”.');
  await expectSynced(page, 'Basic Rock Beat');
});

test('a song file without audio: pick your copy, and it is checked', async ({ page }) => {
  await syncedSong(page);
  await page.getByRole('button', { name: 'Export Basic Rock Beat as a file' }).click();
  const file = await saved(page, 'Save song file');
  expect(readFileSync(file.path).byteLength).toBeLessThan(20_000); // no audio inside
  // On another computer: without the song, nor its audio.
  await deleteSong(page, 'Basic Rock Beat');

  await page.getByTestId('import-file').setInputFiles(file.path);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('import-recording')).toContainText(
    'Its audio is not in the file',
  );
  // Picked with others: the same name, another format (48 kHz), the same length: found by name.
  const [many] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByRole('button', { name: 'Pick audio files…' }).click(),
  ]);
  await many.setFiles([
    { ...TAKE, buffer: clickTrack(30, 97.3, 1.234, 48000) },
    { ...TAKE, name: 'unrelated.wav', buffer: clickTrack(10, 120) },
  ]);
  await expect(dialog.getByTestId('audio-matched')).toHaveText(
    'Found 1 of 1 recording in 2 files.',
  );
  await expect(dialog.getByTestId('audio-match')).toHaveText(
    '“take.wav”, 0:30: Probably the same recording in another format. Check that bar 1 is in place in Setup.',
  );
  // Another recording, picked by hand: warned, not refused.
  const pick = async (file: typeof TAKE) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      dialog.getByRole('button', { name: /^Pick (your copy|another)…$/ }).click(),
    ]);
    await chooser.setFiles(file);
  };
  await pick({ ...TAKE, name: 'other.wav', buffer: clickTrack(45, 120) });
  await expect(dialog.getByTestId('audio-match')).toContainText(
    '“other.wav”, 0:45: This seems to be a different recording',
  );
  // The student's own copy of the same recording.
  await pick({ ...TAKE, name: 'my copy.wav' });
  await expect(dialog.getByTestId('audio-match')).toHaveText(
    '“my copy.wav”, 0:30: The same recording: the sync fits.',
  );
  await page.screenshot({ path: test.info().outputPath('import-without-audio.png') });
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.getByRole('status')).toHaveText('Imported “Basic Rock Beat”.');
  await expect(page.locator('.card', { hasText: 'Basic Rock Beat' })).toHaveCount(1);
  // It has the sync, with the picked audio.
  await expectSynced(page, 'Basic Rock Beat');
});

test('a song file without audio, imported where its audio is: replace keeps it, keep both too', async ({
  page,
}) => {
  await syncedSong(page);
  await page.getByRole('button', { name: 'Export Basic Rock Beat as a file' }).click();
  const file = await saved(page, 'Save song file');

  // Replace: the recording already here is used, not deleted with the song it replaces.
  await page.getByTestId('import-file').setInputFiles(file.path);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('One song is already in your library.');
  await expect(dialog.getByTestId('audio-on-device')).toHaveText(
    'Its audio is already on this device (“take.wav”).',
  );
  await expect(dialog.getByRole('button', { name: 'Pick audio files…' })).toHaveCount(0);
  await dialog.getByRole('radio', { name: /^Replace/ }).check();
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.getByRole('status')).toHaveText('Imported “Basic Rock Beat”.');
  await expect(page.locator('.card', { hasText: 'Basic Rock Beat' })).toHaveCount(1);
  await expectSynced(page, 'Basic Rock Beat');

  // Keep both: the new copy gets the same audio.
  await page.getByTestId('import-file').setInputFiles(file.path);
  await expect(dialog.getByRole('radio', { name: 'Keep both' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.getByRole('status')).toHaveText('Imported “Basic Rock Beat”.');
  await expect(page.locator('.card', { hasText: 'Basic Rock Beat' })).toHaveCount(2);
  for (const n of [0, 1]) {
    await page.locator('.card').nth(n).getByRole('button', { name: 'Open' }).click();
    await page.getByRole('link', { name: 'Setup' }).click();
    await expect(page.getByTestId('sync-info')).toContainText(SYNCED);
    await page.goto('./');
  }
});

test('back up everything, restore it; Groove Studio backup; the storage view', async ({ page }) => {
  await syncedSong(page);
  await page.getByTestId('import-file').setInputFiles('examples/song-structure.json');
  await page.getByRole('dialog').getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.locator('.card')).toHaveCount(2);

  await page.getByRole('button', { name: 'Back up…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('storage')).toContainText(
    'On this device: 2 songs, 1 recording (2.6 MB of audio).',
  );
  // The MP3s are on the computer already: left out by default, so the backup stays small.
  await expect(
    dialog.getByRole('checkbox', { name: "Include the recordings' audio" }),
  ).not.toBeChecked();
  await page.screenshot({ path: test.info().outputPath('backup.png') });
  const backup = await saved(page, 'Save backup');
  expect(backup.name).toMatch(/^Groove Mate backup \d{4}-\d{2}-\d{2}\.groovemate$/);
  expect(readFileSync(backup.path).byteLength).toBeLessThan(40_000);

  await page.getByRole('button', { name: 'Back up…' }).click();
  const studio = await saved(page, 'Save Groove Studio backup');
  const json = JSON.parse(readFileSync(studio.path, 'utf8'));
  expect(json.kind).toBe('groove-studio-backup');
  const example = (name: string) =>
    JSON.parse(readFileSync(`examples/${name}.json`, 'utf8')).grooves[0];
  // The records as imported: Groove Studio gets back what it made.
  expect(json.grooves.map((g: { name: string }) => g.name).sort()).toEqual(
    ['Basic Rock Beat', 'Song Structure Demo'].sort(),
  );
  const rock = json.grooves.find((g: { name: string }) => g.name === 'Basic Rock Beat');
  expect(rock.song).toEqual(example('basic-rock-beat').song);

  await deleteSong(page, 'Basic Rock Beat');
  await deleteSong(page, 'Song Structure Demo');
  await page.getByRole('button', { name: 'Back up…' }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByRole('button', { name: 'Restore from a backup…' }).click(),
  ]);
  await chooser.setFiles(backup.path);
  await expect(dialog).toContainText('Restore from');
  // All the audio files at once: each finds its song (here, the take by its bytes).
  await expect(dialog).toContainText('One recording’s audio is not in this file.');
  const [many] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByRole('button', { name: 'Pick audio files…' }).click(),
  ]);
  await many.setFiles([
    { ...TAKE, name: 'other.wav', buffer: clickTrack(45, 120) },
    { ...TAKE, name: 'Take (renamed).wav' },
  ]);
  await expect(dialog.getByTestId('audio-matched')).toHaveText(
    'Found 1 of 1 recording in 2 files.',
  );
  await expect(dialog.getByTestId('audio-match')).toHaveText(
    '“Take (renamed).wav”, 0:30: The same recording: the sync fits.',
  );
  await page.screenshot({ path: test.info().outputPath('restore.png') });
  await dialog.getByRole('button', { name: 'Import 2 songs' }).click();
  await expect(page.getByRole('status')).toContainText('Imported');
  await expect(page.locator('.card')).toHaveCount(2);
  await expectSynced(page, 'Basic Rock Beat');
});

test('a file opened with the installed app goes to the import, from any page', async ({ page }) => {
  await page.addInitScript(() => {
    const g = globalThis as { launch?: (files: File[]) => void };
    let consumer: ((params: unknown) => void) | null = null;
    // Chromium has its own (with nothing queued): this one stands in for it.
    Object.defineProperty(globalThis, 'launchQueue', {
      configurable: true,
      value: { setConsumer: (c: (params: unknown) => void) => (consumer = c) },
    });
    g.launch = (files) => consumer?.({ files: files.map((f) => ({ getFile: async () => f })) });
  });
  await openExample(page, 'basic-rock-beat'); // on the song's page
  const text = readFileSync('examples/song-structure.json', 'utf8');
  await page.evaluate((text) => {
    (globalThis as unknown as { launch: (files: File[]) => void }).launch([
      new File([text], 'song-structure.json', { type: 'application/json' }),
    ]);
  }, text);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Import from song-structure.json');
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.locator('.card')).toHaveCount(2);
});

test('a file that is not a Groove Mate file says what it is', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('import-file').setInputFiles({
    name: 'song.groovemate',
    mimeType: 'text/html',
    buffer: Buffer.from('<!DOCTYPE html><html><body>Sign in</body></html>'),
  });
  await expect(page.getByRole('status')).toContainText(
    'This is a web page, not a Groove Mate file.',
  );
});
