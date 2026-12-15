// SPDX-License-Identifier: GPL-2.0-only
// Song Setup's zoomable waveform: the view's zoom, scrolling, following and bar lookups.
import { describe, expect, it } from 'vitest';
import {
  barAt,
  centerOn,
  clampView,
  followPlayhead,
  initialView,
  inView,
  labelEvery,
  MIN_SPAN,
  scaleLabel,
  scrollBy,
  timeStep,
  wholeView,
  zoomAt,
} from '../../src/core/sync/waveView.ts';

const DURATION = 250; // a 4:10 song
/** 2 s bars from 1.5 s. */
const BARS = Array.from({ length: 120 }, (_, i) => 1.5 + 2 * i);

describe('waveView', () => {
  it('opens on about 16 bars from just before bar 1', () => {
    const view = initialView(BARS, DURATION);
    expect(view.start).toBeCloseTo(0, 6); // 1.5 − 2: clamped to the recording's start
    expect(view.span).toBeCloseTo(34, 6);
    expect(inView(view, BARS[0]!)).toBe(true);
    expect(inView(view, BARS[16]!)).toBe(true);
    expect(inView(view, BARS[17]!)).toBe(false);
  });

  it('opens on the whole recording when it is short', () => {
    expect(initialView(BARS.slice(0, 4), 10)).toEqual({ start: 0, span: 10 });
    expect(initialView([], 10)).toEqual({ start: 0, span: 10 });
  });

  it('stays inside the recording, no closer than MIN_SPAN', () => {
    expect(clampView({ start: -5, span: 20 }, DURATION)).toEqual({ start: 0, span: 20 });
    expect(clampView({ start: 245, span: 20 }, DURATION)).toEqual({ start: 230, span: 20 });
    expect(clampView({ start: 10, span: 0.1 }, DURATION)).toEqual({ start: 10, span: MIN_SPAN });
    expect(clampView({ start: 10, span: 999 }, DURATION)).toEqual(wholeView(DURATION));
  });

  it('zooms around the pointer, which stays where it is on screen', () => {
    const view = { start: 40, span: 40 };
    const at = 50; // a quarter across
    const closer = zoomAt(view, 2, at, DURATION);
    expect(closer.span).toBe(20);
    expect((at - closer.start) / closer.span).toBeCloseTo(0.25, 9);
    const back = zoomAt(closer, 0.5, at, DURATION);
    expect(back.start).toBeCloseTo(40, 9);
    expect(back.span).toBeCloseTo(40, 9);
    // Zooming out past the whole song shows the whole song.
    expect(zoomAt(view, 1 / 64, at, DURATION)).toEqual(wholeView(DURATION));
  });

  it('scrolls and centers within the recording', () => {
    const view = { start: 40, span: 20 };
    expect(scrollBy(view, 5, DURATION)).toEqual({ start: 45, span: 20 });
    expect(scrollBy(view, -100, DURATION)).toEqual({ start: 0, span: 20 });
    expect(centerOn(view, 100, DURATION)).toEqual({ start: 90, span: 20 });
    expect(centerOn(view, 249, DURATION)).toEqual({ start: 230, span: 20 });
  });

  it('turns a page when the playhead nears the right edge', () => {
    const view = { start: 40, span: 20 };
    expect(followPlayhead(view, 50, DURATION)).toBe(view);
    expect(followPlayhead(view, 58, DURATION)).toEqual({ start: 56, span: 20 });
    // Scrolled away by hand: left alone.
    expect(followPlayhead(view, 100, DURATION)).toBe(view);
    // Near the end the page stops at the end.
    expect(followPlayhead({ start: 225, span: 20 }, 244, DURATION)).toEqual({
      start: 230,
      span: 20,
    });
  });

  it('finds the bar under a time', () => {
    expect(barAt(BARS, 0)).toBe(0); // before bar 1: bar 1
    expect(barAt(BARS, 1.5)).toBe(0);
    expect(barAt(BARS, 3.49)).toBe(0);
    expect(barAt(BARS, 3.5)).toBe(1);
    expect(barAt(BARS, 100)).toBe(49);
    expect(barAt(BARS, 9999)).toBe(119);
    expect(barAt([], 5)).toBe(0);
  });

  it('numbers fewer bars as they get narrow', () => {
    expect(labelEvery({ start: 0, span: 20 }, 1000, 2)).toBe(1); // 100 px a bar
    expect(labelEvery({ start: 0, span: 250 }, 1000, 2)).toBe(4); // 8 px a bar
    expect(labelEvery({ start: 0, span: 250 }, 1000, 0)).toBe(1);
  });

  it('marks time as finely as there is room for', () => {
    expect(timeStep({ start: 0, span: 250 }, 1000)).toBe(30); // 4 px a second
    expect(timeStep({ start: 0, span: 20 }, 1000)).toBe(2); // 50 px a second
    expect(timeStep({ start: 0, span: 2 }, 1000)).toBe(0.2);
    expect(scaleLabel(8, 1)).toBe('0:08');
    expect(scaleLabel(68.5, 0.5)).toBe('1:08.5');
    expect(scaleLabel(8.25, 0.05)).toBe('0:08.25');
    expect(scaleLabel(59.99, 0.1)).toBe('1:00.0');
  });
});
