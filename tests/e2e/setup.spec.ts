// SPDX-License-Identifier: GPL-2.0-only
// Phase 2C: the sync tools of Song Setup (tempo, first downbeat, tap tempo, nudges, undo,
// preview with click), saved with the song.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { clickTrack, expectPlayhead, openExample } from './helpers.ts';

// A take at 97.3 BPM whose bar 1 starts 1.234 s in.
const TAKE = { name: 'take.wav', mimeType: 'audio/wav', buffer: clickTrack(30, 97.3, 1.234) };

async function setUp(page: Page) {
  await openExample(page, 'basic-rock-beat'); // 100 BPM, 8 bars
  await page.getByRole('link', { name: 'Setup' }).click();
  await page.getByTestId('audio-file').setInputFiles(TAKE);
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0:00.000, 100 beats');
}

/** Type into a field and leave it (its change event). */
async function enter(page: Page, testId: string, value: string) {
  await page.getByTestId(testId).fill(value);
  await page.getByTestId(testId).press('Tab');
}

/** Leave any text field, so the page's keys work. */
const unfocus = (page: Page) => page.getByRole('heading', { name: 'Synchronization' }).click();

test('typed tempo and first downbeat place the bars; nudge, undo, kept', async ({ page }) => {
  await setUp(page);
  const info = page.getByTestId('sync-info');
  await enter(page, 'bpm', '97.3');
  await enter(page, 'first-downbeat', '1.234');
  await expect(info).toContainText('Bar 1 at 0:01.234, 97.3 beats');
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');

  // How long a beat and a bar are, and where bar N starts: 60 / 97.3 = 0.61665 s a beat.
  const timing = page.getByTestId('bar-timing');
  await expect(timing).toContainText('1 beat = 60 ÷ 97.3 ≈ 0.6166 s');
  await expect(timing).toContainText('1 bar = 4 × 0.6166 ≈ 2.4666 s');
  await expect(timing).toContainText(
    'The Nth bar played (repeats counted) starts at 1.234 + (N − 1) × 2.4666 s',
  );
  await expect(timing).toContainText('the 5th, bar 1 (3/4), at 0:11.100');

  // Bar 5 = 16 beats later: 1.234 + 16 · 60 / 97.3 = 11.100 s.
  await page.getByLabel('Preview bar').fill('5');
  await expect(page.getByTestId('preview-time')).toContainText(
    'The 5th bar played, bar 1 (3/4), starts at 0:11.100 in the recording.',
  );

  await unfocus(page);
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(info).toContainText('Bar 1 at 0:01.254');
  await expect(page.getByTestId('first-downbeat')).toHaveValue('1.254');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(info).toContainText('Bar 1 at 0:01.244');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(info).toContainText('Bar 1 at 0:01.254');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(info).toContainText('Bar 1 at 0:01.244');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(info).toContainText('Bar 1 at 0:01.234');

  // Out of range: refused, nothing changes.
  await enter(page, 'bpm', '500');
  await expect(page.getByRole('alert')).toContainText('between 20 and 400');
  await expect(info).toContainText('97.3 beats');
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');

  await page.reload();
  await expect(info).toContainText('Bar 1 at 0:01.234, 97.3 beats');
  // Kept: shown again when coming back to Setup.
  await expect(page.getByTestId('bar-timing')).toContainText('1.234 + (N − 1) × 2.4666 s');

  // Preview with click plays the preview bar from a bar before it, so the music leads in.
  await page.getByLabel('Preview bar').fill('5');
  await page.getByTestId('preview').click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 2 / 2 · 2/4');
  await expectPlayhead(page);
  await page.getByRole('button', { name: 'Stop' }).click();
  // Bar 1 at 1.234 s: the lead-in is the recording's start, before bar 1 (the count-in's
  // clicks that fall after it sound).
  await page.getByLabel('Preview bar').fill('1');
  await page.getByTestId('preview').click();
  await expect(page.getByTestId('bar-indicator')).toHaveText('Before bar 1');
  await page.getByRole('button', { name: 'Stop' }).click();

  await page.getByRole('link', { name: 'Save & Practice' }).click();
  await expect(page).toHaveURL(/#\/song\/[^/]+$/);
  await expect(page.getByRole('checkbox', { name: 'Recording' })).toBeChecked();
});

test('tap tempo with T; set the first downbeat with B while listening', async ({ page }) => {
  await setUp(page);
  await unfocus(page);
  const beatMs = 60_000 / 97.3;
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('t');
    if (i < 7) await page.waitForTimeout(beatMs);
  }
  // The wiring only: T reaches tap tempo and the result is applied. The fit itself is
  // tested in tests/unit/sync.test.ts; the test runner's key timing is too loose for it.
  const tapped = page.getByTestId('tap-result');
  await expect(tapped).toContainText('from 8 taps');
  const bpm = Number(/([\d.]+) BPM/.exec((await tapped.textContent()) ?? '')![1]);
  expect(Math.abs(bpm - 97.3)).toBeLessThan(15);
  await expect(page.getByTestId('sync-info')).toContainText(`${bpm} beats`);
  // One tapping session is one undo step.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('sync-info')).toContainText('100 beats');

  // Stopped, B can't hear anything.
  await page.keyboard.press('b');
  await expect(page.getByRole('alert')).toContainText('Play the recording');

  // Bar 1 at 5 s: "From the start" plays from before it; B sets it where it is heard.
  await enter(page, 'first-downbeat', '5');
  await page.getByRole('button', { name: 'From the start' }).click();
  await expect(page.getByTestId('bar-indicator')).toHaveText('Before bar 1');
  await unfocus(page);
  // The recording must really be sounding: the audio clock 1.5 s past the planned start (a
  // CI sound server can take seconds to start it; before then the heard time is the start).
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const audio = (
            globalThis as {
              grooveMateAudio?: () => { currentTime: number; plan: { ctxFrom: number }[] | null };
            }
          ).grooveMateAudio?.();
          const start = audio?.plan?.[0]?.ctxFrom;
          return start === undefined ? -1 : audio!.currentTime - start;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(1.5);
  await page.keyboard.press('b');
  await expect(page.getByTestId('sync-info')).not.toContainText('Bar 1 at 0:05.000');
  const downbeat = Number(await page.getByTestId('first-downbeat').inputValue());
  expect(downbeat).toBeGreaterThan(0);
  expect(downbeat).toBeLessThan(5);
  // Still playing: the edit retimed the song without stopping it.
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('the waveform zooms; click picks a bar, double-click plays, Alt+click an exact spot', async ({
  page,
}) => {
  await setUp(page); // 100 BPM: 2.4 s bars from 0 s; the take is 30 s
  const detail = page.getByTestId('waveform-detail');
  const range = page.getByTestId('waveform-range');
  const bar = page.getByTestId('bar-indicator');
  const box = (await detail.boundingBox())!;
  /** Where recording time `sec` is on the detail view showing [from, from + span). */
  const at = (sec: number, from: number, span: number) => ({
    x: ((sec - from) / span) * box.width,
    y: box.height / 2,
  });

  // 8 bars: the whole take shows.
  await expect(range).toHaveText('Bars 1 (1/4)–2 (4/4)');
  await expect(page.getByRole('button', { name: 'Whole song' })).toBeDisabled();
  await detail.click({ position: at(5.5, 0, 30) });
  await expect(bar).toHaveText('Bar 1 / 2 · 2/4');

  // Zoom in around the middle: 7.5 s to 22.5 s.
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(range).toHaveText('Bars 2 (2/4)–2 (4/4)');
  await detail.click({ position: at(10, 7.5, 15) });
  await expect(bar).toHaveText('Bar 1 / 2 · 3/4');
  await detail.click({ position: at(11, 7.5, 15), modifiers: ['Alt'] });
  await expect(bar).toHaveText(/^In bar 1 \/ 2 · 3\/4, at 0:1[01]\.\d{3}$/);

  // The overview moves the view; Whole song shows it all again.
  const overview = page.getByTestId('waveform-overview');
  const strip = (await overview.boundingBox())!;
  await overview.click({ position: { x: strip.width * 0.05, y: strip.height / 2 } });
  await expect(range).toHaveText('Bars 1 (1/4)–1 (4/4)');
  await page.getByRole('button', { name: 'Whole song' }).click();
  await expect(range).toHaveText('Bars 1 (1/4)–2 (4/4)');

  // Ctrl/⌘+scroll zooms at the pointer.
  await detail.hover({ position: at(3, 0, 30) });
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect(range).not.toHaveText('Bars 1 (1/4)–2 (4/4)');

  // Double-click plays from that bar.
  await page.getByRole('button', { name: 'Whole song' }).click();
  await detail.dblclick({ position: at(13, 0, 30) });
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(bar).toHaveText('Bar 2 / 2 · 3/4');
  await expectPlayhead(page);
  await page.getByRole('button', { name: 'Stop' }).click();
});

test('the waveform shows the time under the pointer; a clicked spot can be made bar 1', async ({
  page,
}) => {
  await setUp(page); // the take is 30 s, shown whole
  const detail = page.getByTestId('waveform-detail');
  const box = (await detail.boundingBox())!;
  const x = (8.19 / 30) * box.width;
  await detail.hover({ position: { x, y: 40 } });
  await expect(page.getByTestId('waveform-hover')).toHaveText(/^0:08\.\d{3} · bar 2 \(2\/4\)$/);
  await detail.click({ position: { x, y: 40 } });
  const clicked = page.getByTestId('waveform-clicked');
  await expect(clicked).toHaveText(/^Clicked 0:08\.\d{3}$/);
  const sec = Number(/0:(\d+\.\d+)/.exec((await clicked.textContent()) ?? '')![1]);
  await page.getByRole('button', { name: 'Make this bar 1' }).click();
  await expect(page.getByTestId('first-downbeat')).toHaveValue(String(sec));
  await expect(page.getByTestId('sync-info')).toContainText(`Bar 1 at 0:0${sec.toFixed(3)}`);
  await expect(page.getByTestId('bar-indicator')).toHaveText('Bar 1 / 2 · 1/4');
  // Undoable like any sync edit.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0:00.000');
});

test('the drum lane: drag it to move bar 1, Shift+drag a later bar to fit the tempo', async ({
  page,
}) => {
  await setUp(page); // 100 BPM, bar 1 at 0 s; the take is 30 s, shown whole
  const lane = page.getByTestId('drum-lane');
  await expect(lane).toBeVisible({ timeout: 20_000 });
  // Measured before each drag: typing in a field can scroll the page.
  let box = (await lane.boundingBox())!;
  const xAt = (sec: number) => box.x + (sec / 30) * box.width;
  const y = () => box.y + box.height / 2;
  const downbeat = page.getByTestId('first-downbeat');
  const bpm = page.getByTestId('bpm');

  // Drag 1.234 s later: bar 1 follows, shown while dragging.
  await page.mouse.move(xAt(5), y());
  await page.mouse.down();
  await page.mouse.move(xAt(6.234), y(), { steps: 5 });
  await expect(page.getByTestId('drum-lane-change')).toHaveText(/^\+12\d\d ms$/);
  await page.mouse.up();
  await expect(page.getByTestId('drum-lane-change')).toHaveCount(0);
  await expect.poll(async () => Number(await downbeat.inputValue())).toBeCloseTo(1.234, 1);
  const dragged = Number(await downbeat.inputValue());
  await expect(page.getByTestId('sync-info')).toContainText(', 100 beats');

  // A first downbeat finer than a millisecond (a B tap) is left as it is by a stretch.
  await enter(page, 'first-downbeat', '1.2345');
  const first = 1.2345;

  // Shift+drag 15 s in, 0.5 s later: bar 1 stays, the tempo drops to fit.
  await lane.scrollIntoViewIfNeeded();
  box = (await lane.boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(xAt(15), y());
  await page.mouse.down();
  await page.mouse.move(xAt(15.5), y(), { steps: 5 });
  await expect(page.getByTestId('drum-lane-change')).toHaveText(/^100 → 9\d\.\d+ BPM$/);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const expected = (100 * (15 - first)) / (15.5 - first);
  await expect.poll(async () => Number(await bpm.inputValue())).toBeCloseTo(expected, 0);
  await expect(downbeat).toHaveValue('1.2345');

  // Each drag is one undo step.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(bpm).toHaveValue('100');
  await expect(downbeat).toHaveValue('1.2345');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(downbeat).toHaveValue(String(dragged));
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(downbeat).toHaveValue('0');
});

test('the drum lane: Alt+drag a bar adds a pause before it; drag after it to change it', async ({
  page,
}) => {
  await setUp(page); // 100 BPM (2.4 s bars), bar 1 at 0 s; the take is 30 s, shown whole
  const lane = page.getByTestId('drum-lane');
  await expect(lane).toBeVisible({ timeout: 20_000 });
  // Measured before each drag: typing in a field can scroll the page.
  let box = (await lane.boundingBox())!;
  const xAt = (sec: number) => box.x + (sec / 30) * box.width;
  const yOf = () => box.y + box.height / 2;
  const change = page.getByTestId('drum-lane-change');
  const pause = page.getByLabel('Pause before bar 2 (2/4) (s)');
  const pauseValue = async () => Number(await pause.inputValue());

  // Alt+drag near bar 4 (7.2 s), 0.5 s later: a pause before bar 4; bar 1 stays.
  await page.keyboard.down('Alt');
  await page.mouse.move(xAt(7.4), yOf());
  await page.mouse.down();
  await page.mouse.move(xAt(7.9), yOf(), { steps: 5 });
  await expect(change).toHaveText(/^Pause before bar 2 \(2\/4\): \+0\.\d{3} s$/);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(pauseValue).toBeCloseTo(0.5, 1);
  const first = await pauseValue();
  await expect(page.getByTestId('first-downbeat')).toHaveValue('0');
  // The bars from bar 4 on are that much later.
  await expect(page.getByTestId('bar-timing')).toContainText('+ the pauses before it');
  await expect(page.getByTestId('bar-timing')).toContainText(
    `the 5th, bar 1 (3/4), at 0:${(9.6 + first).toFixed(3).padStart(6, '0')}`,
  );
  const detail = page.getByTestId('waveform-detail');
  await detail.hover({ position: { x: (7.3 / 30) * box.width, y: 40 } });
  await expect(page.getByTestId('waveform-hover')).toContainText('bar 1 (2/4)');

  // A plain drag after the pause changes it: 0.25 s more.
  await page.mouse.move(xAt(12), yOf());
  await page.mouse.down();
  await page.mouse.move(xAt(12.25), yOf(), { steps: 5 });
  await expect(change).toHaveText(/^Pause before bar 2 \(2\/4\): \+0\.\d{3} s$/);
  await page.mouse.up();
  await expect.poll(pauseValue).toBeCloseTo(first + 0.25, 1);
  const longer = await pauseValue();

  // Typed, then removed with ✕; each edit is one undo step.
  await enter(page, 'pause-4', '0.3');
  await expect(pause).toHaveValue('0.3');
  await page.getByRole('button', { name: 'Remove the pause before bar 2 (2/4)' }).click();
  await expect(page.getByTestId('pauses')).toHaveCount(0);
  await expect(page.getByTestId('bar-timing')).not.toContainText('pauses');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pause).toHaveValue('0.3');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pause).toHaveValue(String(longer));
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pause).toHaveValue(String(first));
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('pauses')).toHaveCount(0);

  // Kept, like the rest of the sync.
  await enter(page, 'first-downbeat', '0.5');
  await lane.scrollIntoViewIfNeeded();
  box = (await lane.boundingBox())!;
  await page.keyboard.down('Alt');
  await page.mouse.move(xAt(7.4 + 0.5), yOf());
  await page.mouse.down();
  await page.mouse.move(xAt(8.4), yOf(), { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(pauseValue).toBeGreaterThan(0.3);
  const kept = await pause.inputValue();
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');
  await page.reload();
  await expect(pause).toHaveValue(kept);
});

test('Cmd/Ctrl+drag splits the drum lane too; then only the part after the split moves', async ({
  page,
}) => {
  await setUp(page); // 100 BPM (2.4 s bars), bar 1 at 0 s; the take is 30 s, shown whole
  const lane = page.getByTestId('drum-lane');
  await expect(lane).toBeVisible({ timeout: 20_000 });
  const box = (await lane.boundingBox())!;
  const xAt = (sec: number) => box.x + (sec / 30) * box.width;
  const y = box.y + box.height / 2;
  // ⌘ on a Mac, Ctrl elsewhere: split at bar 6 (12 s), 0.4 s later.
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.move(xAt(12.1), y);
  await page.mouse.down();
  await page.mouse.move(xAt(12.5), y, { steps: 5 });
  await expect(page.getByTestId('drum-lane-change')).toHaveText(/^Pause before bar 2 \(3\/4\): /);
  await page.mouse.up();
  await page.keyboard.up('ControlOrMeta');
  const pause = page.getByTestId('pause-6');
  await expect.poll(async () => Number(await pause.inputValue())).toBeCloseTo(0.4, 1);
  const first = Number(await pause.inputValue());

  // A plain drag on the later part: only it moves (the pause grows), bar 1 stays.
  await page.mouse.move(xAt(20), y);
  await page.mouse.down();
  await page.mouse.move(xAt(20.3), y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await pause.inputValue())).toBeCloseTo(first + 0.3, 1);
  await expect(page.getByTestId('first-downbeat')).toHaveValue('0');
  await expect(page.getByTestId('bar-timing')).toContainText('the 5th, bar 1 (3/4), at 0:09.600');
});

test('a clicked spot: add a pause before the bar nearest it, then type its length', async ({
  page,
}) => {
  await setUp(page); // 100 BPM (2.4 s bars), bar 1 at 0 s; the take is 30 s, shown whole
  await expect(page.getByTestId('drum-lane')).toBeVisible({ timeout: 20_000 });
  const detail = page.getByTestId('waveform-detail');
  const box = (await detail.boundingBox())!;
  await detail.click({ position: { x: (7.0 / 30) * box.width, y: 40 } }); // near bar 4 (7.2 s)
  const add = page.getByRole('button', { name: 'Add a pause before bar 2 (2/4)' });
  await add.click();
  await expect(page.getByTestId('pause-4')).toHaveValue('0.5');
  await expect(add).toBeDisabled();
  await enter(page, 'pause-4', '0.25');
  await expect(page.getByTestId('bar-timing')).toContainText('the 5th, bar 1 (3/4), at 0:09.850');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('pause-4')).toHaveValue('0.5');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('pauses')).toHaveCount(0);
  await expect(add).toBeEnabled();
});

test('dragging the drum lane keeps the view where it is (it moves bar 1, the start)', async ({
  page,
}) => {
  await setUp(page);
  const lane = page.getByTestId('drum-lane');
  await expect(lane).toBeVisible({ timeout: 20_000 });
  // Zoomed in on the middle: bar 1, where Play starts, is out of view.
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const range = page.getByTestId('waveform-range');
  const before = await range.textContent();
  expect(before).not.toContain('Bars 1 (1/4)');
  const box = (await lane.boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 360, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(await page.getByTestId('first-downbeat').inputValue()))
    .toBeGreaterThan(0);
  await expect(range).toHaveText(before!);

  // Picking a start elsewhere still brings it into view.
  await page.getByRole('button', { name: 'From the start' }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(range).toContainText('Bars 1 (1/4)');
});

test('levels: a second drum sheet for the same song shares its recording and starts from its sync', async ({
  page,
}) => {
  await setUp(page);
  await enter(page, 'bpm', '97.3');
  await enter(page, 'first-downbeat', '1.234');
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');
  await page.getByRole('link', { name: '← Score' }).click();
  await page.getByRole('link', { name: '← My Songs' }).click();

  const card = page.locator('.card');
  const storage = async () => {
    await page.getByRole('button', { name: 'Back up…' }).click();
    await expect(page.getByTestId('storage')).toContainText('of audio');
    const text = (await page.getByTestId('storage').textContent()) ?? '';
    await page.keyboard.press('Escape');
    return text;
  };
  const before = await storage();
  const audioSize = /\((.+) of audio\)/.exec(before)![1];

  // A song on its own is level 1; levels 2 and 3 can be added.
  await expect(card.getByRole('button', { name: 'Level 1 of Basic Rock Beat' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const chooser = page.waitForEvent('filechooser');
  await card.getByRole('button', { name: 'Add level 2 to Basic Rock Beat' }).click();
  await (await chooser).setFiles('examples/teacher-arrangement.json');
  await expect(page.getByRole('status')).toContainText(
    'Added level 2 of “Basic Rock Beat”. It plays the same recording',
  );
  await expect(card).toHaveCount(1);
  const level2 = card.getByRole('button', { name: 'Level 2 of Basic Rock Beat' });
  await expect(level2).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('88 BPM · 4 bars'); // the teacher's sheet
  await expect(card.getByRole('button', { name: 'Add level 3 to Basic Rock Beat' })).toBeVisible();
  // The audio is stored once.
  const after = await storage();
  expect(after).toContain('2 recordings');
  expect(after).toContain(`(${audioSize} of audio)`);
  await page.screenshot({ path: test.info().outputPath('levels.png') });

  // Level 2 opens its own sheet, named so; its setup starts from level 1's.
  await card.getByRole('button', { name: 'Open' }).click();
  await expect(page.getByTestId('level')).toHaveText('Level 2');
  await expect(page).toHaveTitle('Basic Rock Beat · Level 2 · Groove Mate');
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page.getByTestId('recording-info')).toContainText('take.wav');
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0:01.234, 97.3 beats');
  // Its own setup: a change here leaves level 1's as it was.
  await enter(page, 'first-downbeat', '1.5');
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');
  await page.goto('./');
  await card.getByRole('button', { name: 'Level 1 of Basic Rock Beat' }).click();
  await expect(card).toContainText('100 BPM · 2 bars');
  await card.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0:01.234, 97.3 beats');
  await page.goto('./');

  // A new name is the song's: every level gets it.
  await page.getByRole('button', { name: 'Edit Basic Rock Beat' }).click();
  await page.getByRole('dialog').getByLabel('Title').fill('Back in Black');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await card.getByRole('button', { name: 'Level 2 of Back in Black' }).click();
  await expect(card.locator('.title')).toHaveText('Back in Black');

  // Deleting level 1 keeps level 2 and its recording.
  page.once('dialog', (d) => {
    expect(d.message()).toBe(
      'Delete level 1 of “Back in Black” from this device? The other levels stay.',
    );
    void d.accept();
  });
  await card.getByRole('button', { name: 'Level 1 of Back in Black' }).click();
  await card.getByRole('button', { name: 'Delete Back in Black' }).click();
  await expect(card.getByRole('button', { name: 'Add level 1 to Back in Black' })).toBeVisible();
  await card.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page.getByTestId('recording-info')).toContainText('take.wav');
  await expect(page.getByTestId('sync-info')).toContainText('Bar 1 at 0:01.500');
});

test('a second track: a drumless version of the same length starts with the sync; switch in Setup and Practice', async ({
  page,
}) => {
  await setUp(page);
  const info = page.getByTestId('sync-info');
  await enter(page, 'bpm', '97.3');
  await enter(page, 'first-downbeat', '1.234');
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');
  await expect(page.getByRole('combobox', { name: 'Track' })).toHaveCount(0);

  // The same length (30 s): the sync is copied.
  await page.getByTestId('another-audio-file').setInputFiles({
    name: 'drumless.wav',
    mimeType: 'audio/wav',
    buffer: clickTrack(30, 97.3, 1.234, 22050),
  });
  await expect(page.getByRole('status')).toContainText(
    'It is as long as “take.wav”, so it starts with that one’s sync',
  );
  const track = page.getByRole('combobox', { name: 'Track' });
  await expect(track.locator('option:checked')).toHaveText('drumless.wav');
  await expect(page.getByTestId('recording-info')).toContainText('drumless.wav');
  await expect(info).toContainText('Bar 1 at 0:01.234, 97.3 beats');

  // Each track keeps its own sync: change this one, the first stays.
  await enter(page, 'first-downbeat', '1.3');
  await expect(info).toContainText('Bar 1 at 0:01.300');
  await expect(page.getByTestId('sync-saved')).toHaveText('Saved');
  await track.selectOption({ label: 'take.wav' });
  await expect(page.getByTestId('recording-info')).toContainText('take.wav');
  await expect(info).toContainText('Bar 1 at 0:01.234, 97.3 beats');

  // A recording of another length starts with its own default sync.
  await page.getByTestId('another-audio-file').setInputFiles({
    name: 'live.wav',
    mimeType: 'audio/wav',
    buffer: clickTrack(20, 100),
  });
  await expect(page.getByTestId('recording-info')).toContainText('live.wav');
  await expect(info).toContainText('Bar 1 at 0:00.000, 100 beats');
  await expect(track.locator('option')).toHaveText(['take.wav', 'drumless.wav', 'live.wav']);

  // Practice: switching tracks while playing carries on from the same bar.
  await page.getByRole('link', { name: '← Score' }).click();
  const practiceTrack = page.getByRole('combobox', { name: 'Track' });
  await expect(practiceTrack.locator('option:checked')).toHaveText('live.wav');
  await practiceTrack.selectOption({ label: 'take.wav' });
  await page.getByRole('button', { name: 'Play' }).click();
  const bar = page.getByTestId('bar-indicator');
  await expect(bar).toHaveText('Bar 1 / 2 · 2/4', { timeout: 15_000 });
  await practiceTrack.selectOption({ label: 'drumless.wav' });
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 });
  // On from bar 3, straight in (no count-in), not from the start: bar 1 would show 2.5 s.
  await expect(bar).not.toContainText('Count-in');
  await expect(bar).toHaveText(/^Bar [12] \/ 2 · 2\/4$/, { timeout: 1_500 });
  await page.waitForTimeout(1_000);
  await expect(bar).toHaveText(/^Bar ([12] \/ 2 · 2\/4|1 \/ 2 · 3\/4)$/);
  await page.getByRole('button', { name: 'Pause' }).click();

  // Kept: the track chosen last, and the card says how many.
  await page.reload();
  await expect(practiceTrack.locator('option:checked')).toHaveText('drumless.wav');
  await page.getByRole('link', { name: '← My Songs' }).click();
  await expect(page.locator('.card')).toContainText('With 3 recordings');
});
