// SPDX-License-Identifier: GPL-2.0-only
// Phase 1: import, library, score view and pages, in a real browser with a fresh IndexedDB.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const example = (name: string) => `examples/${name}.json`;

/** Errors in the page, so every test also checks that nothing went wrong quietly. */
function watchErrors(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
  });
  return problems;
}

async function importFile(page: Page, file: string) {
  await page.getByTestId('import-file').setInputFiles(file);
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** Every score line on screen sits fully inside the page area. */
async function linesInsidePage(page: Page) {
  const area = (await page.locator('.page').boundingBox())!;
  for (const line of await page.getByTestId('score-line').all()) {
    const box = (await line.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(area.y - 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height + 0.5);
  }
}

test('import a Song JSON, keep it after a refresh, open its score', async ({ page }) => {
  const problems = watchErrors(page);
  await page.goto('./');
  await expect(page.getByText('No songs yet.')).toBeVisible();

  await importFile(page, example('song-structure'));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1 song to import');
  await expect(dialog).toContainText('Nothing to report');
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(dialog).toBeHidden();

  const card = page.locator('.card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('4/4');
  await expect(card).toContainText('11 bars (15 with repeats)');

  await page.reload();
  await expect(page.locator('.card')).toHaveCount(1);

  await page.locator('.card').getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(/#\/song\//);
  await expect(page.getByTestId('score-line').first()).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText(/Page 1 \/ \d+/);
  await expect(page.getByRole('radio', { name: 'Written' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  // Unrolled: more lines (repeats written out), and the choice is saved with the song.
  const writtenLines = await countAllLines(page);
  await page.getByRole('radio', { name: 'Unrolled' }).click();
  await expect(page.getByRole('radio', { name: 'Unrolled' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(await countAllLines(page)).toBeGreaterThan(writtenLines);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Unrolled' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  await page.getByRole('link', { name: '← My Songs' }).click();
  await expect(page.getByRole('heading', { name: 'My Songs' })).toBeVisible();
  expect(problems).toEqual([]);
});

/** Lines over all pages: step through them with the Next button. */
async function countAllLines(page: Page): Promise<number> {
  await page.keyboard.press('Home');
  let total = 0;
  for (;;) {
    await expect(page.getByTestId('score-line').first()).toBeVisible();
    total += await page.getByTestId('score-line').count();
    const next = page.getByRole('button', { name: 'Next page' });
    if (await next.isDisabled()) break;
    const before = await page.getByTestId('page-indicator').textContent();
    await next.click();
    await expect(page.getByTestId('page-indicator')).not.toHaveText(before!);
  }
  await page.keyboard.press('Home');
  return total;
}

test('resizing changes only the page breaks; no line is ever cut off', async ({ page }) => {
  const problems = watchErrors(page);
  await page.setViewportSize({ width: 1000, height: 420 });
  await page.goto('./');
  await importFile(page, example('song-structure'));
  await page.getByRole('button', { name: 'Import 1 song' }).click();
  await page.locator('.card .title').click();
  await expect(page.getByTestId('score-line').first()).toBeVisible();

  const indicator = page.getByTestId('page-indicator');
  const pagesSmall = Number((await indicator.textContent())!.split('/')[1]);
  expect(pagesSmall).toBeGreaterThan(1);
  const linesSmall = await countAllLines(page);
  await linesInsidePage(page);

  // Arrow keys turn pages.
  await page.keyboard.press('ArrowRight');
  await expect(indicator).toHaveText(`Page 2 / ${pagesSmall}`);
  await linesInsidePage(page);
  await page.keyboard.press('ArrowLeft');
  await expect(indicator).toHaveText(`Page 1 / ${pagesSmall}`);

  await page.setViewportSize({ width: 1000, height: 1400 });
  await expect(indicator).not.toHaveText(`Page 1 / ${pagesSmall}`);
  const pagesTall = Number((await indicator.textContent())!.split('/')[1]);
  expect(pagesTall).toBeLessThan(pagesSmall);
  expect(await countAllLines(page)).toBe(linesSmall);
  await linesInsidePage(page);
  expect(problems).toEqual([]);
});

test('add a groove from a pasted Groove Scribe link, with its problems reported', async ({
  page,
}) => {
  const problems = watchErrors(page);
  await page.goto('./');
  await page
    .getByLabel('Or paste a Groove Scribe link')
    .fill(
      'https://www.mikeslessons.com/gscribe/?TimeSig=4/4&Div=8&Title=Short%20hat&H=|xxxxxxx|&S=|----o---|&K=|o---o---|',
    );
  await page.getByRole('button', { name: 'Add groove' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Short hat');
  await expect(dialog).toContainText('H: 7 steps, expected 8; the last step plays as a rest');
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.locator('.card')).toContainText('Short hat');
  await page.locator('.card .title').click();
  await expect(page.getByTestId('score-line')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('a Song JSON dropped on the page is imported', async ({ page }) => {
  await page.goto('./');
  const text = readFileSync(example('teacher-arrangement'), 'utf8');
  const dataTransfer = await page.evaluateHandle((json) => {
    const dt = new DataTransfer();
    dt.items.add(new File([json], 'teacher-arrangement.json', { type: 'application/json' }));
    return dt;
  }, text);
  await page.dispatchEvent('main', 'dragover', { dataTransfer });
  await page.dispatchEvent('main', 'drop', { dataTransfer });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Import from teacher-arrangement.json');
  await dialog.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.locator('.card')).toHaveCount(1);
});

test('a bare query pasted without a link works too', async ({ page }) => {
  await page.goto('./');
  await page
    .getByLabel('Or paste a Groove Scribe link')
    .fill('?TimeSig=4/4&Div=8&Title=Bare&H=|xxxxxxxx|&S=|----o---|&K=|o---o---|');
  await page.getByRole('button', { name: 'Add groove' }).click();
  await expect(page.getByRole('dialog')).toContainText('Nothing to report');
});

test('a file that is not a Song JSON is refused with a message', async ({ page }) => {
  await page.goto('./');
  await page.getByTestId('import-file').setInputFiles({
    name: 'notes.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"title": "not a backup"}'),
  });
  await expect(page.getByRole('status')).toContainText('not a Song JSON');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a song can be deleted, and an unknown song link says so', async ({ page }) => {
  await page.goto('./');
  await importFile(page, example('six-eight'));
  await page.getByRole('button', { name: 'Import 1 song' }).click();
  await expect(page.locator('.card')).toHaveCount(1);
  const title = (await page.locator('.card .title').textContent())!;

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: `Delete ${title}` }).click();
  await expect(page.getByText('No songs yet.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('No songs yet.')).toBeVisible();

  await page.goto('./#/song/nope');
  await expect(page.getByRole('alert')).toContainText('not in the library');
  // A malformed escape in a pasted link opens the library, not a blank page.
  await page.goto('./#/song/%E0');
  await expect(page.getByRole('heading', { name: 'My Songs' })).toBeVisible();
});
