// SPDX-License-Identifier: GPL-2.0-only
// Phase 4: Stage Mode. Full screen with only what a player at the kit needs, the screen kept
// on, and page turns that move nothing on the page.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { openExample } from './helpers.ts';

/** A stand-in Screen Wake Lock that counts requests; `drop()` lets it go, as hiding a tab does. */
async function fakeWakeLock(page: Page) {
  await page.addInitScript(() => {
    const state = {
      requests: 0,
      held: 0,
      sentinel: null as null | { released: boolean },
      /** How long a request takes (ms). */
      delay: 0,
    };
    (globalThis as { wakeLockState?: typeof state }).wakeLockState = state;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: () => {
          state.requests++;
          state.held++;
          const sentinel = {
            released: false,
            release: () => {
              if (!sentinel.released) state.held--;
              sentinel.released = true;
              return Promise.resolve();
            },
          };
          state.sentinel = sentinel;
          return new Promise((resolve) => setTimeout(() => resolve(sentinel), state.delay));
        },
      },
    });
  });
}

const wakeLock = (page: Page) =>
  page.evaluate(() => {
    const s = (globalThis as { wakeLockState?: { requests: number; held: number } }).wakeLockState!;
    return { requests: s.requests, held: s.held };
  });

test('Stage: F and the Stage button, only the score and what a player needs, Esc leaves; the screen stays on', async ({
  page,
}) => {
  await fakeWakeLock(page);
  await openExample(page, 'song-structure'); // 96 BPM, Intro, Verse ×2, Chorus, Outro
  await expect(page.getByTestId('stage-bar')).toHaveCount(0);

  await page.keyboard.press('f');
  const bar = page.getByTestId('stage-bar');
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('heading')).toHaveText('Song Structure Demo');
  await expect(page.getByTestId('stage-tempo')).toHaveText('♩ = 96');
  await expect(page.getByTestId('stage-part')).toHaveText('Intro');
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 1 / 11');
  await expect(page.getByTestId('page-indicator')).toHaveText(/^Page 1 \/ \d+$/);
  await expect(page.getByTestId('score-line').first()).toBeVisible();
  // No editing tools: no speed, loop, mix, view or setup controls.
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Loop|Written|Unrolled/ })).toHaveCount(0);
  await expect(page.getByRole('link')).toHaveCount(0);
  await expect.poll(() => wakeLock(page)).toEqual({ requests: 1, held: 1 });

  // The keys still work: Space plays, - slows down (shown in the tempo), → moves a bar.
  await page.keyboard.press('-');
  await expect(page.getByTestId('stage-tempo')).toHaveText('♩ = 95 (99%)');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 2 / 11');
  await page.keyboard.press(' ');
  await expect(page.getByTestId('beat-indicator').locator('.dot.on')).toHaveCount(1, {
    timeout: 10_000,
  });

  // A hidden tab loses the lock; shown again, it is asked for again.
  await page.evaluate(() => {
    void (
      globalThis as { wakeLockState?: { sentinel: { release: () => Promise<void> } } }
    ).wakeLockState!.sentinel.release();
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => wakeLock(page)).toEqual({ requests: 2, held: 1 });

  // Esc leaves Stage, and the music carries on (one engine for both views).
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('stage-bar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect.poll(() => wakeLock(page)).toEqual({ requests: 2, held: 0 });

  // The Stage button, and its Exit button.
  await page.getByRole('button', { name: 'Stage' }).click();
  await expect(page.getByTestId('stage-bar')).toBeVisible();
  await page.getByRole('button', { name: 'Exit' }).click();
  await expect(page.getByTestId('stage-bar')).toHaveCount(0);
  await page.keyboard.press(' ');
});

/** Each frame for `ms`: the bar being played, where its band is on screen, the page shown. */
async function watchFrames(page: Page, ms: number) {
  return page.evaluate(
    (ms) =>
      new Promise<{ bar: string; top: number | null; page: string }[]>((resolve) => {
        const frames: { bar: string; top: number | null; page: string }[] = [];
        const end = performance.now() + ms;
        const step = (now: number) => {
          const text = (id: string) =>
            document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? '';
          const band = document.querySelector('[data-testid="current-bar"]');
          frames.push({
            bar: text('bar-indicator'),
            top: band ? band.getBoundingClientRect().top : null,
            page: text('page-indicator'),
          });
          if (now < end) requestAnimationFrame(step);
          else resolve(frames);
        };
        requestAnimationFrame(step);
      }),
    ms,
  );
}

/** The bar being played was on screen in every frame, and never moved while it was played. */
function expectStill(frames: { bar: string; top: number | null; page: string }[]) {
  // From the count-in on: before it, the view may still be settling after entering Stage.
  const start = frames.findIndex((f) => f.bar === 'Count-in');
  expect(start).toBeGreaterThanOrEqual(0);
  const playing = frames.slice(start).filter((f) => f.bar.startsWith('Bar'));
  expect(playing.length).toBeGreaterThan(100);
  expect(playing.filter((f) => f.top === null)).toEqual([]);
  const byBar = new Map<string, number[]>();
  for (const f of playing) byBar.set(f.bar, [...(byBar.get(f.bar) ?? []), f.top!]);
  for (const [bar, tops] of byBar) {
    expect(Math.max(...tops) - Math.min(...tops), `${bar} moved`).toBeLessThan(1);
  }
}

test('Stage page turns move nothing: whole page and half page', async ({ page, browserName }) => {
  // Frame timing is checked in Chromium only (PLAN Phase 3, decided 3).
  test.skip(browserName !== 'chromium', 'telemetry in Chromium only');
  // Two rows to a page in Stage: the Intro and Verse on page 1, the Chorus and Outro on page 2.
  await page.addInitScript(() => {
    (globalThis as { grooveMateFollowLog?: unknown[] }).grooveMateFollowLog = [];
  });
  await page.setViewportSize({ width: 1000, height: 460 });
  await openExample(page, 'song-structure');
  await page.keyboard.press('f');
  const pager = page.getByTestId('page-indicator');
  await expect(pager).toHaveText('Page 1 / 2');

  // Whole page: from bar 10, the turn to page 2 keeps the Verse line in its place.
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 6 / 11 · 2/2');
  await page.keyboard.press(' ');
  let frames = await watchFrames(page, 7_000);
  await page.keyboard.press(' ');
  expect(frames.some((f) => f.page === 'Page 2 / 2')).toBe(true);
  expectStill(frames);
  await page.screenshot({ path: test.info().outputPath('stage-whole.png') });

  // Half page: the Chorus line takes the top while the Verse (bottom) is played.
  await page.keyboard.press('Escape');
  await page.getByText('Follow').click();
  await page.getByRole('combobox', { name: 'How the page turns' }).selectOption('half');
  await page.getByText('Follow').click();
  await page.keyboard.press('f');
  await page.keyboard.press('Home');
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 5 / 11 · 2/2');
  await page.keyboard.press(' ');
  frames = await watchFrames(page, 4_500);
  await page.screenshot({ path: test.info().outputPath('stage-half.png') });
  frames = frames.concat(await watchFrames(page, 4_000));
  await page.keyboard.press(' ');
  expectStill(frames);
  // While the Verse (line 1, the bottom row) was played, the Chorus (line 2) was on top.
  const log = await page.evaluate(
    () =>
      (globalThis as { grooveMateFollowLog?: { line: number; lines: number[] }[] })
        .grooveMateFollowLog!,
  );
  expect(log.some((f) => f.line === 1 && f.lines.join() === '2,1')).toBe(true);
});

test('Stage: a tab shown again while the first wake lock is on its way asks once; leaving lets it go', async ({
  page,
}) => {
  await fakeWakeLock(page);
  await openExample(page, 'basic-rock-beat');
  await page.evaluate(() => {
    (globalThis as { wakeLockState?: { delay: number } }).wakeLockState!.delay = 500;
  });
  await page.keyboard.press('f');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => wakeLock(page)).toEqual({ requests: 1, held: 1 });
  await page.keyboard.press('Escape');
  await expect.poll(() => wakeLock(page)).toEqual({ requests: 1, held: 0 });
});

test('Stage: turning to a short last page keeps the line played in its row', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'telemetry in Chromium only');
  // Three rows a page: the Intro, Verse and Chorus, then the Fill alone on page 2.
  await page.setViewportSize({ width: 1000, height: 520 });
  await openExample(page, 'song-structure');
  await page.keyboard.press('f');
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 / 2');
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 9 / 11');
  await page.keyboard.press(' ');
  const frames = await watchFrames(page, 10_000);
  await page.keyboard.press(' ');
  expect(frames.some((f) => f.page === 'Page 2 / 2')).toBe(true);
  expectStill(frames);
});

test('second screen: the score in its own window, played from the controls here', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await openExample(page, 'song-structure'); // 96 BPM, 15 bars with repeats
  const opening = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Second screen' }).click();
  const screen = await opening;

  // There: the score and what a player needs; here: the controls, no score.
  await expect(screen.getByTestId('stage-bar').getByRole('heading')).toHaveText(
    'Song Structure Demo',
  );
  await expect(screen.getByTestId('score-line').first()).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(screen).toHaveTitle('Song Structure Demo · Score · Groove Mate');
  // Styled as here (the window starts blank): light text on the dark bar.
  expect(
    await screen.getByTestId('stage-bar').evaluate((bar) => getComputedStyle(bar).color),
  ).not.toBe('rgb(0, 0, 0)');
  await expect(page.getByTestId('on-second-screen')).toBeVisible();
  await expect(page.getByTestId('score-line')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Second screen' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Every line on the second screen fits its page.
  const area = (await screen.locator('.page').boundingBox())!;
  expect(area.height).toBeGreaterThan(100);
  for (const line of await screen.getByTestId('score-line').all()) {
    const box = (await line.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height + 0.5);
  }

  await screen.screenshot({ path: test.info().outputPath('second-screen.png') });

  // Play here: the bar moves there, on that window's frames. This page draws none (as when
  // it is minimised or covered: a hidden page gets no frames), and the TV still follows.
  await page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
  await page.getByRole('button', { name: 'Play' }).click();
  await expect(screen.getByTestId('bar-indicator')).toHaveText('Bar 2 / 11', { timeout: 15_000 });
  // Keys pressed there work too: Space pauses.
  await screen.locator('body').press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();

  // Closing it brings the score back here.
  await screen.close();
  await expect(page.getByTestId('score-line').first()).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('on-second-screen')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Second screen' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(problems).toEqual([]);
});
