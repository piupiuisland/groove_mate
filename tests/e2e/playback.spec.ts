// SPDX-License-Identifier: GPL-2.0-only
// Phase 2: score playback in a real browser (the audio device is a fake one in headless runs).
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { explainAudio } from './helpers.ts';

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
  await expect(bar).toHaveText('Bar 1 / 2 · 1/4');
  await expect(page.getByTestId('current-bar')).toHaveCount(1);

  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expectBar(page, 'Bar 2 / 2 · 1/4');
  expect(samples.length).toBe(26);
  expect(samples.every((s) => s === 200)).toBe(true);

  // Space pauses where it is; Stop goes back to where Play started.
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(bar).not.toHaveText('Bar 1 / 2 · 1/4');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(bar).toHaveText('Bar 1 / 2 · 1/4');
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
  await expect(bar).toHaveText('Bar 3 / 11 · 1/2');
  await expect(line.getByTestId('current-bar')).toHaveCount(1);

  // Focus a checkbox, as a click on it leaves it: Space must still play and pause.
  const click = page.getByRole('checkbox', { name: 'Click' });
  await click.focus();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(click).toBeChecked();
  // Playback starts at bar 3 and moves on to bar 4, highlighted on the same line.
  await expect(bar).toHaveText('Bar 3 / 11 · 1/2');
  await expectBar(page, 'Bar 4 / 11 · 1/2');
  await expect(line.getByTestId('current-bar')).toHaveCount(1);
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await expect(click).toBeChecked();
  // Paused at the bar heard; Space carries on from there.
  await expect(bar).toHaveText(/Bar [4-5] \/ 11 · 1\/2/);
  const paused = await bar.textContent();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(bar).toHaveText(paused!);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(bar).toHaveText('Bar 3 / 11 · 1/2');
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
  // 150% at most on screen.
  // A held + stops at 100% (past it a recording goes silent); a fresh press goes on.
  await speed.selectOption('1');
  await page.keyboard.press('-');
  await expect(speed).toHaveValue('0.99');
  await page.keyboard.down('+');
  await expect(speed).toHaveValue('1');
  await page.keyboard.down('+'); // held: a repeat
  await page.keyboard.down('+');
  await page.keyboard.up('+');
  await expect(speed).toHaveValue('1');
  await page.keyboard.press('+');
  await expect(speed).toHaveValue('1.01'); // above 100% too (drums and click only)
  await speed.selectOption('1.5');
  await page.keyboard.press('+');
  await expect(speed).toHaveValue('1.5'); // the top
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
  await expect(bar).toHaveText('Bar 3 / 11 · 1/2');
  await line.click({ position: { x: box.width * 0.5, y: box.height / 2 }, modifiers: ['Shift'] });
  await expect(loop).toHaveAttribute('aria-pressed', 'true');
  await expect(loop).toHaveText(/^Loop\s3–[4-6] \(1\/2\)$/);
  // The "to" field in played bar numbers: bars 3–4.
  await page.getByText('Loop options').click();
  const to = page.getByRole('spinbutton', { name: 'Loop to bar' });
  await to.fill('4');
  await to.press('Enter');
  await expect(loop).toHaveText(/^Loop\s3–4 \(1\/2\)$/);
  // The fields count the bars as played; the sheet's numbers next to them.
  await expect(page.getByTestId('loop-bars-hint')).toHaveText(
    'Counted with repeats: 3–4 are bars 3–4 (1/2) of the sheet.',
  );
  await expect(line.getByTestId('loop-bar')).toHaveCount(2);
  await expect(page.getByRole('combobox', { name: 'Gap between passes' })).toHaveValue('1');
  await expect(page.getByRole('combobox', { name: 'Count-in' })).toHaveValue('1');
  await page.getByText('Loop options').click();

  // Play: a bar of count-in, bars 3 and 4, then bar 3 again.
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(bar).toHaveText(/^Count-in [1-4]$/);
  await expectBar(page, 'Bar 3 / 11 · 1/2');
  await expectBar(page, 'Bar 4 / 11 · 1/2');
  await expectBar(page, 'Bar 3 / 11 · 1/2');
  // L: the loop off (kept, dashed); the song plays on past bar 4.
  await page.keyboard.press('l');
  await expect(loop).toHaveAttribute('aria-pressed', 'false');
  await expect(line.locator('.loop.off')).toHaveCount(2);
  await expectBar(page, 'Bar 5 / 11 · 1/2');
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
  await expect(loop).toHaveText(/^Loop\s3–4 \(1\/2\)$/);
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
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 1 / 5 · 1/2');
  await expect(page.getByTestId('score-line').first().locator('svg').first()).toBeVisible();

  await page.getByRole('button', { name: 'Play' }).click();
  await expectBar(page, 'Bar 1 / 5 · 2/2');
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(problems).toEqual([]);
});

/** What the score view drew in each frame while playing (ScoreView's telemetry). */
interface FollowFrame {
  at: number;
  tick: number;
  measure: number;
  countdown: number | null;
  line: number | null;
  lines: number[];
  cursor: { line: number; x: number } | null;
}

const followLog = (page: Page) =>
  page.evaluate(
    () => (globalThis as { grooveMateFollowLog?: FollowFrame[] }).grooveMateFollowLog ?? [],
  );

/**
 * Over a run of frames: the bar heard is always on screen, and the line of bar `played` came
 * on screen at least `earlyMs` before that bar was first heard.
 */
function expectFollowed(frames: FollowFrame[], played: number, earlyMs: number) {
  const music = frames.filter((f) => f.countdown === null && f.line !== null);
  expect(music.length).toBeGreaterThan(50);
  for (const f of music) expect(f.lines).toContain(f.line);
  const heard = music.findIndex((f) => f.measure === played);
  expect(heard).toBeGreaterThan(0);
  const line = music[heard]!.line!;
  // The last frame before it without that line on screen.
  let shownFrom = heard;
  while (shownFrom > 0 && music[shownFrom - 1]!.lines.includes(line)) shownFrom--;
  expect(shownFrom).toBeGreaterThan(0); // it did turn
  expect(music[heard]!.at - music[shownFrom]!.at).toBeGreaterThan(earlyMs);
}

test('following the music: ←/→ by bar, ↑/↓ by page, Home; the page turns a beat ahead at 75%, also for a loop jumping back', async ({
  page,
  browserName,
}) => {
  // Timing is checked by telemetry in Chromium only (PLAN Phase 3, decided 3).
  test.skip(browserName !== 'chromium', 'telemetry in Chromium only');
  await page.addInitScript(() => {
    (globalThis as { grooveMateFollowLog?: unknown[] }).grooveMateFollowLog = [];
  });
  // Two lines to a page: the Intro and Verse on page 1, the Chorus and Outro on page 2.
  await page.setViewportSize({ width: 1000, height: 460 });
  await openExample(page, 'song-structure'); // 96 BPM: a 4/4 bar every 2.5 s (3.3 s at 75%)
  const bar = page.getByTestId('bar-indicator');
  const pager = page.getByTestId('page-indicator');
  await expect(pager).toHaveText('Page 1 / 2');

  // Keys: ↓/↑ by page; ←/→ by bar, showing its page; Home back to bar 1.
  await page.keyboard.press('ArrowDown');
  await expect(pager).toHaveText('Page 2 / 2');
  await page.keyboard.press('ArrowUp');
  await expect(pager).toHaveText('Page 1 / 2');
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  await expect(bar).toHaveText('Bar 7 / 11');
  await expect(pager).toHaveText('Page 2 / 2');
  await page.keyboard.press('ArrowLeft');
  await expect(bar).toHaveText('Bar 6 / 11 · 2/2'); // the Verse's second pass, on page 1
  await expect(pager).toHaveText('Page 1 / 2');
  await expect(page.getByTestId('next-page')).toHaveText('Next page: bar 7');
  await page.keyboard.press('Home');
  await expect(bar).toHaveText('Bar 1 / 11');
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(bar).toHaveText('Bar 6 / 11 · 2/2');

  // At 75%, from bar 10: page 2 is shown a beat (0.83 s) before bar 11 is heard.
  await page.getByRole('combobox', { name: 'Speed' }).selectOption('0.75');
  await page.keyboard.press(' ');
  await expectBar(page, 'Bar 7 / 11');
  await expect(pager).toHaveText('Page 2 / 2');
  await expect(page.getByTestId('cursor')).toHaveCount(1);
  await page.keyboard.press(' ');
  const turn = await followLog(page);
  expectFollowed(turn, 10, 600);
  // Within 20 ms of the music, checked indirectly: this measures the frame rate, not the
  // cursor against the audio. Each frame draws the cursor from that frame's heard tick
  // (positionAt(), itself checked against the audio by the drift tests; the x for a tick by
  // the unit tests), so it is at most one frame old: 16.7 ms at 60 frames a second. Most
  // frames, that is; a busy CI machine drops some.
  const gaps = turn.slice(1).map((f, i) => f.at - turn[i]!.at);
  gaps.sort((a, b) => a - b);
  expect(gaps[Math.floor(gaps.length * 0.9)]).toBeLessThanOrEqual(20);
  // And it moves right through each bar.
  const inBar = turn.filter((f) => f.measure === 9 && f.cursor && f.countdown === null);
  expect(inBar.at(-1)!.cursor!.x).toBeGreaterThan(inBar[0]!.cursor!.x);

  // A loop over bars 10–11 (page 1, then page 2): page 1 comes back before bar 10 is due.
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.evaluate(() => {
    (globalThis as { grooveMateFollowLog?: unknown[] }).grooveMateFollowLog = [];
  });
  await page.getByText('Loop options').click();
  await page.getByRole('combobox', { name: 'Count-in' }).selectOption('0');
  const from = page.getByRole('spinbutton', { name: 'Loop from bar' });
  await from.fill('10');
  await from.press('Enter');
  const to = page.getByRole('spinbutton', { name: 'Loop to bar' });
  await to.fill('11');
  await to.press('Enter');
  await page.getByText('Loop options').click();
  await expect(page.getByRole('button', { name: /^Loop/ })).toHaveText(/^Loop\s6 \(2\/2\)–7$/);
  await page.getByRole('button', { name: 'Play' }).click();
  await expectBar(page, 'Bar 7 / 11');
  await expectBar(page, 'Bar 6 / 11 · 2/2');
  await expect(pager).toHaveText('Page 1 / 2');
  await page.keyboard.press(' ');
  const wrap = await followLog(page);
  const second = wrap.findIndex((f, i) => i > 0 && f.measure === 9 && wrap[i - 1]!.measure === 10);
  expect(second).toBeGreaterThan(0);
  expectFollowed(wrap.slice(wrap.findIndex((f) => f.measure === 10)), 9, 600);
});

test('highlight a beat or the notes sounding, kept with the song', async ({ page }) => {
  await openExample(page, 'basic-rock-beat');
  await page.getByText('Follow').click();
  await page.getByRole('combobox', { name: 'Highlight' }).selectOption('beat');
  await page.getByText('Follow').click();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(page.getByTestId('current-beat')).toHaveCount(1);
  await expect(page.getByTestId('cursor')).toHaveCount(1);
  await page.keyboard.press(' ');
  await page.getByText('Follow').click();
  await page.getByRole('combobox', { name: 'Highlight' }).selectOption('note');
  await page.getByText('Follow').click();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('current-note').first()).toBeVisible();
  await expect(page.getByTestId('current-beat')).toHaveCount(0);
  await page.keyboard.press(' ');
  await page.reload();
  await page.getByText('Follow').click();
  await expect(page.getByRole('combobox', { name: 'Highlight' })).toHaveValue('note');
});

test('keys still work while a dropdown has focus, as after a pick with the mouse', async ({
  page,
}) => {
  await openExample(page, 'basic-rock-beat');
  const speed = page.getByRole('combobox', { name: 'Speed' });
  await speed.selectOption('0.75');
  // selectOption leaves focus elsewhere; a mouse pick leaves it on the dropdown.
  await speed.focus();
  await expect(speed).toBeFocused();
  await page.keyboard.press('-');
  await expect(speed.locator('option:checked')).toHaveText('74%');
  await expect(speed).not.toBeFocused();
  await speed.focus();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('the speed trainer: a loop starts slow and goes up a step each pass; kept with the song', async ({
  page,
}) => {
  await openExample(page, 'basic-rock-beat'); // 100 BPM: a 4/4 bar every 2.4 s
  const speed = page.getByRole('combobox', { name: 'Speed' });
  await page.getByText('Loop options').click();
  await page.getByRole('combobox', { name: 'Count-in' }).selectOption('0');
  await page.getByText('Loop options').click();
  await page.keyboard.press('l'); // loop bar 1

  await page.getByText('Trainer', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Speed trainer' }).check();
  await page.getByRole('combobox', { name: 'Trainer from' }).selectOption('0.7');
  await page.getByRole('combobox', { name: 'Trainer up to' }).selectOption('0.9');
  await page.getByRole('combobox', { name: 'Trainer step' }).selectOption('0.1');
  await page.getByRole('combobox', { name: 'Trainer every' }).selectOption('1');
  await expect(page.locator('.hint')).toHaveText(
    'Each Play of the loop starts at 70% and goes up 10% every pass, up to 90%.',
  );
  await page.screenshot({ path: test.info().outputPath('trainer.png') });
  await page.getByText('Trainer on').click();

  await page.getByRole('button', { name: 'Play' }).click();
  await explainAudio(page, () => expect(speed).toHaveValue('0.7', { timeout: 10_000 }));
  await expect(speed).toHaveValue('0.8', { timeout: 10_000 });
  await expect(speed).toHaveValue('0.9', { timeout: 10_000 });
  // Then it stays at the target.
  await page.waitForTimeout(3_000);
  await expect(speed).toHaveValue('0.9');
  await page.getByRole('button', { name: 'Pause' }).click();

  // Kept with the song; a new Play starts slow again.
  await page.reload();
  await expect(page.getByText('Trainer on')).toBeVisible();
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(speed).toHaveValue('0.7', { timeout: 10_000 });
  await page.getByRole('button', { name: 'Pause' }).click();
});

test("the unrolled view names each page by the sheet's bar and pass", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await openExample(page, 'song-structure'); // Intro 1–2, Verse 3–6 twice, Chorus 7–10, Fill 11
  const pager = page.getByTestId('page-indicator');
  const first = page.getByText(/^from bar /);
  await page.getByRole('radio', { name: 'Unrolled' }).click();
  await expect(pager).toHaveText('Page 1 / 3');
  await expect(first).toHaveText('from bar 1');
  // Page 2 starts with the Verse's second pass: written bar 3, not the 7th bar played.
  await page.keyboard.press('PageDown');
  await expect(pager).toHaveText('Page 2 / 3');
  await expect(first).toHaveText('from bar 3 (2/2)');
  await page.keyboard.press('PageDown');
  await expect(first).toHaveText('from bar 11');
});
