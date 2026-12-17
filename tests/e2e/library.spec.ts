// SPDX-License-Identifier: GPL-2.0-only
// Phase 1: import, library, score view and pages, in a real browser with a fresh IndexedDB.
import { readFileSync, writeFileSync } from 'node:fs';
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

  // ↓ and ↑ turn pages (← and → move by bar).
  await page.keyboard.press('ArrowDown');
  await expect(indicator).toHaveText(`Page 2 / ${pagesSmall}`);
  await linesInsidePage(page);
  await page.keyboard.press('ArrowUp');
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

test('songs are renamed, put in folders, kept as favorites, found, copied and listed when played', async ({
  page,
}) => {
  const problems = watchErrors(page);
  await page.goto('./');
  await expect(page).toHaveTitle('Groove Mate');
  for (const name of ['basic-rock-beat', 'teacher-arrangement']) {
    await importFile(page, example(name));
    await page.getByRole('button', { name: 'Import 1 song' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  const cards = page.locator('.card');
  const titles = cards.locator('.title');
  await expect(cards).toHaveCount(2);
  // No folder yet: no folder list.
  await expect(page.getByRole('combobox', { name: 'Folder' })).toHaveCount(0);

  // Rename, with an artist and a new folder; kept after a reload.
  await page.getByRole('button', { name: 'Edit Basic Rock Beat' }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Title').fill('Back in Black');
  await edit.getByLabel('Artist').fill('AC/DC');
  await edit.getByLabel('Folder').fill('Rock');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(page.getByRole('status')).toHaveText('Saved “Back in Black”.');
  await page.reload();
  const rock = cards.filter({ hasText: 'Back in Black' });
  await expect(rock).toContainText('AC/DC · 4/4');
  await expect(rock.locator('.folder')).toHaveText('Rock');
  await expect(rock).toContainText('Score only');

  // A folder shows only its songs.
  const folder = page.getByRole('combobox', { name: 'Folder' });
  await folder.selectOption('Rock');
  await expect(titles).toHaveText(['Back in Black']);
  await folder.selectOption('All folders');
  await expect(cards).toHaveCount(2);

  // Search: title, artist or folder, any case.
  const search = page.getByRole('searchbox', { name: 'Search songs' });
  await search.fill('funk');
  await expect(titles).toHaveText(["Funk Groove (teacher's version)"]);
  await search.fill('ac/dc');
  await expect(titles).toHaveText(['Back in Black']);
  await search.fill('jazz');
  await expect(page.getByText('No song matches.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all songs' }).click();
  await expect(search).toHaveValue('');
  await expect(cards).toHaveCount(2);

  // Favorites: none yet, then the one starred (kept after a reload).
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(page.getByText('No favorites yet')).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  const star = page.getByRole('button', { name: 'Favorite Back in Black' });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(titles).toHaveText(['Back in Black']);

  // Duplicate: a new song with its settings, shown even from Favorites (the copy is not one).
  await page.getByRole('button', { name: 'Duplicate Back in Black' }).click();
  await expect(page.getByRole('status')).toHaveText('Made “Back in Black (copy)”.');
  await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(titles).toHaveText([
    'Back in Black (copy)',
    'Back in Black',
    "Funk Groove (teacher's version)",
  ]);
  await expect(cards.first().locator('.folder')).toHaveText('Rock');
  await expect(page.getByRole('button', { name: 'Favorite Back in Black (copy)' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );

  // Recently played: a song played; the window shows its name while it is open.
  await page.getByRole('button', { name: 'Recently played' }).click();
  await expect(page.getByText('No song played yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Show all songs' }).click();
  await cards.filter({ hasText: 'Funk Groove' }).getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveTitle("Funk Groove (teacher's version) · Groove Mate");
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page).toHaveTitle("Funk Groove (teacher's version) · Setup · Groove Mate");
  await page.goBack();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('link', { name: '← My Songs' }).click();
  await expect(page).toHaveTitle('Groove Mate');
  await page.getByRole('button', { name: 'Recently played' }).click();
  await expect(titles).toHaveText(["Funk Groove (teacher's version)"]);
  await page.screenshot({ path: test.info().outputPath('library.png') });

  // Moving the last song out of a folder takes the folder away.
  await page.getByRole('button', { name: 'All', exact: true }).click();
  for (const title of ['Back in Black (copy)', 'Back in Black']) {
    await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
    await edit.getByLabel('Folder').fill('');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toBeHidden();
  }
  await expect(page.getByRole('combobox', { name: 'Folder' })).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('practice history: a song played 10 s or more is kept, with its time and speed', async ({
  page,
}) => {
  const problems = watchErrors(page);
  await page.goto('./');
  await importFile(page, example('basic-rock-beat'));
  await page.getByRole('button', { name: 'Import 1 song' }).click();
  const card = page.locator('.card');
  await expect(card).toContainText('Score only');
  await expect(card.getByRole('button', { name: /practice history/ })).toHaveCount(0);

  // A quick listen (under 10 s) is not kept.
  await card.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.waitForTimeout(2_000);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('link', { name: '← My Songs' }).click();
  await expect(card.getByRole('button', { name: /practice history/ })).toHaveCount(0);

  // Played at 75% for 12 s: kept.
  await card.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('combobox', { name: 'Speed' }).selectOption('0.75');
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.waitForTimeout(12_000);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('link', { name: '← My Songs' }).click();
  const history = card.getByRole('button', {
    name: 'Practised today · once, under a minute: practice history of Basic Rock Beat',
  });
  await expect(history).toHaveText('Practised today · once, under a minute');

  // Kept after a reload; the dialog lists the session.
  await page.reload();
  await history.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('history-totals')).toHaveText(
    'Last 7 days: 1 session, under a minute. In all: 1 session, under a minute.',
  );
  const rows = dialog.locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.locator('td').nth(2)).toHaveText('75%');
  await expect(rows.locator('td').nth(3)).toHaveText('Drums');
  await page.screenshot({ path: test.info().outputPath('history.png') });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  expect(problems).toEqual([]);
});

/** The PDF a card's Export PDF button downloads, as text (latin-1). */
async function exportedPdf(page: Page, title: string): Promise<string> {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: `Export ${title} as PDF` }).click();
  const file = await downloading;
  const bytes = readFileSync((await file.path())!);
  // The app names the file; the browser may change it (WebKit on Linux: spaces become "_").
  await expect(page.getByRole('status')).toHaveText(`Saved ${title}.pdf.`);
  return bytes.toString('latin1');
}

test('a song exports as a PDF, on as many A4 pages as it needs', async ({ page }, testInfo) => {
  const problems = watchErrors(page);
  await page.goto('./');
  await importFile(page, example('song-structure'));
  await page.getByRole('dialog').getByRole('button', { name: 'Import 1 song' }).click();

  const short = await exportedPdf(page, 'Song Structure Demo');
  expect(short.startsWith('%PDF-1.4')).toBe(true);
  expect(short).toContain('/Count 1 ');
  // a page is a real picture, not a blank one (a blank A4 JPEG is a few kB)
  const firstImage = Number(/\/DCTDecode \/Length (\d+)/.exec(short)![1]);
  expect(firstImage).toBeGreaterThan(50_000);

  // The same song 12 times over: 132 bars, four to a line, about 8 lines to a page.
  const data = JSON.parse(readFileSync(example('song-structure'), 'utf8')) as {
    grooves: {
      id: string;
      name: string;
      song: { parts: { id: string; blocks: { id: string }[] }[] };
    }[];
  };
  const groove = data.grooves[0]!;
  groove.id = '5d2f0c1e-3b4a-4c6d-8e9f-a0b1c2d3e4f5';
  groove.name = 'Long Song';
  const parts = groove.song.parts;
  groove.song.parts = Array.from({ length: 12 }, (_, k) =>
    parts.map((part) => ({
      ...part,
      id: `${part.id}-${k}`,
      blocks: part.blocks.map((b) => ({ ...b, id: `${b.id}-${k}` })),
    })),
  ).flat();
  const longFile = testInfo.outputPath('long-song.json');
  writeFileSync(longFile, JSON.stringify(data));
  await importFile(page, longFile);
  await page.getByRole('dialog').getByRole('button', { name: 'Import 1 song' }).click();
  const long = await exportedPdf(page, 'Long Song');
  const count = Number(/\/Count (\d+) /.exec(long)![1]);
  expect(count).toBeGreaterThanOrEqual(3);
  expect(count).toBeLessThanOrEqual(6);
  expect(problems).toEqual([]);
});
