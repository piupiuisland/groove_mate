// SPDX-License-Identifier: GPL-2.0-only
// The score moves on the frames of the window showing it, with times on this page's clock.
import { describe, expect, it } from 'vitest';
import { followFrames, type FrameSource } from '../../src/ui/practice/frames.ts';

/** A window whose frames the test draws, its clock started at `timeOrigin`. */
function fakeWindow(timeOrigin: number) {
  const pending = new Map<number, (time: number) => void>();
  let ids = 0;
  const win: FrameSource & { draw(time: number): void; waiting: number } = {
    performance: { timeOrigin },
    requestAnimationFrame(fn) {
      pending.set(++ids, fn);
      return ids;
    },
    cancelAnimationFrame(id) {
      pending.delete(id);
    },
    draw(time) {
      const fns = [...pending.values()];
      pending.clear();
      for (const fn of fns) fn(time);
    },
    get waiting() {
      return pending.size;
    },
  };
  return win;
}

describe('followFrames', () => {
  it("runs on the source's frames, its times put on this page's clock", () => {
    const here = fakeWindow(1_000);
    const screen = fakeWindow(1_450); // opened 450 ms after this page
    const seen: number[] = [];
    const stop = followFrames(screen, here, (now) => seen.push(now));
    screen.draw(100);
    screen.draw(116);
    here.draw(999); // this page's frames (none while it is hidden) play no part
    expect(seen).toEqual([550, 566]);
    stop();
    expect(screen.waiting).toBe(0);
    screen.draw(132);
    expect(seen).toEqual([550, 566]);
  });

  it('on this page itself, its frame times as they are', () => {
    const here = fakeWindow(1_000);
    const seen: number[] = [];
    const stop = followFrames(here, here, (now) => seen.push(now));
    here.draw(40);
    here.draw(56);
    expect(seen).toEqual([40, 56]);
    stop();
  });
});
