<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!--
  The recording's waveform (ARCHITECTURE D6: our own canvas, no WaveSurfer). A zoomed detail
  view, with a line at every bar of the score where the sync puts it, the start and the
  playhead; and under it the whole recording, with the part shown marked.
  - Detail: the time under the pointer is shown, and a time scale runs along the bottom.
    A click picks the bar under the pointer and shows the exact time clicked (which can be
    made bar 1), a double-click plays from it, Alt+click starts at that exact moment. Drag
    (or scroll sideways) to move; Ctrl/⌘+scroll, a pinch or the buttons zoom. While playing
    it follows the playhead.
  - Drums (score), when given: the score's drums as a waveform, placed by the sync. Drag it to
    line its hits up with the recording's (the first downbeat moves); Shift+drag a later bar
    to stretch it, bar 1 and the pauses staying put (the tempo changes). Cmd/Ctrl+drag (or
    Alt/Option+drag) at a bar
    splits the drums there: a pause before that bar moves it and everything after it (dragged
    earlier, it takes time away). A drag anywhere after a pause changes that pause.
  - Overview: click or drag to show that part.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { levelFor, type Peaks } from '../../core/sync/analysis/peaks';
  import { formatClock } from '../practice/format';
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
    type WaveView,
  } from '../../core/sync/waveView';
  import {
    layoutMap,
    partAt,
    pauseSpans,
    setPause,
    shiftLayout,
    stretchLayout,
    type FixedLayout,
  } from '../../core/sync/pauses';

  interface Props {
    peaks: Peaks;
    durationSec: number;
    sampleRate: number;
    /** Recording time of each played bar's start (bar 1 first). */
    barTimes: number[];
    /** A played bar (0-based) as the sheet numbers it, e.g. "3 (2/2)"; else its count. */
    barName?: (bar: number) => string;
    /** Whether a played bar's line is drawn brighter (where a line of the sheet starts). */
    barStrong?: (bar: number) => boolean;
    /** Played bars `from`–`to` (0-based) as the sheet numbers them. */
    barRange?: (from: number, to: number) => string;
    /** Recording time being heard, or null. */
    playhead: number | null;
    /** Recording time Play starts from (a bar's start, or anywhere after Alt+click). */
    startSec: number;
    /** A bar picked (click). */
    onpick?: (bar: number) => void;
    /** Play from a bar (double-click). */
    onplay?: (bar: number) => void;
    /** Start at an exact recording time (Alt+click). */
    onpicktime?: (sec: number) => void;
    /** Make the clicked spot bar 1 (its button shows only when this is given). */
    onbarone?: ((sec: number) => void) | undefined;
    /** Add a pause before a played bar (0-based; its button shows only when this is given). */
    onaddpause?: ((bar: number) => void) | undefined;
    /** The score's drums as a waveform, and where the sync places them (fixed tempo). */
    drums?: DrumLane | null | undefined;
    /** The drum lane dragged into place: its new first downbeat, tempo and pauses. */
    onlanemove?: ((layout: FixedLayout) => void) | undefined;
  }
  interface DrumLane {
    peaks: Peaks;
    sampleRate: number;
    /** Where the sync places the drums: tempo, first downbeat and pauses. */
    layout: FixedLayout;
    /** Where bar 1 is in the track: after a bar of count-in clicks. */
    leadSec: number;
    /** Track seconds a tick lasts (the score's tempo). */
    secPerTick: number;
    /** The recording's tempo now, to show a stretch as a new tempo. */
    bpm: number;
  }
  let {
    peaks,
    durationSec,
    sampleRate,
    barTimes,
    barName = (bar: number) => String(bar + 1),
    barStrong = (bar: number) => bar % 4 === 0,
    barRange = (from: number, to: number) => `${from + 1}–${to + 1}`,
    playhead,
    startSec,
    onpick,
    onplay,
    onpicktime,
    onbarone,
    onaddpause,
    drums = null,
    onlanemove,
  }: Props = $props();

  const DETAIL_HEIGHT = 140;
  /** The time scale's strip at the bottom of the detail view. */
  const SCALE_HEIGHT = 16;
  const OVERVIEW_HEIGHT = 32;
  const LANE_HEIGHT = 64;
  /** A press that moves less than this is a click, not a drag. */
  const DRAG_PX = 4;

  let detail = $state<HTMLCanvasElement>();
  let overview = $state<HTMLCanvasElement>();
  let detailBox = $state<HTMLDivElement>();
  let lane = $state<HTMLCanvasElement>();
  let laneBox = $state<HTMLDivElement>();
  /** The drum lane while it is dragged (not yet saved), or null. */
  let laneEdit = $state.raw<FixedLayout | null>(null);
  /** Where the drums are drawn: being dragged, or as the sync places them. */
  const shownLayout = $derived(laneEdit ?? drums?.layout ?? null);
  const baseMap = $derived(drums ? layoutMap(drums.layout) : null);
  const shownMap = $derived(laneEdit ? layoutMap(laneEdit) : baseMap);
  /** Bar lines (and the start) follow the drums while they are dragged. */
  const moved = (t: number) =>
    laneEdit && baseMap && shownMap ? shownMap.mediaAt(baseMap.tickAt(t)) : t;
  const shownBars = $derived(laneEdit ? barTimes.map(moved) : barTimes);
  const shownStart = $derived(moved(startSec));
  /** The pauses' empty time in the recording (positive pauses). */
  const gaps = $derived(shownLayout ? pauseSpans(shownLayout).filter((s) => s.sec > 0) : []);
  let width = $state(0);
  let view = $state.raw<WaveView>({ start: 0, span: 1 });

  // A new recording opens on its first bars; a sync edit (new bar times) keeps the view.
  let viewFor = '';
  $effect(() => {
    const id = `${peaks.recordingId}:${durationSec}`;
    if (id === viewFor || !(durationSec > 0)) return;
    viewFor = id;
    view = initialView(
      untrack(() => barTimes),
      durationSec,
    );
  });

  // Follow the playhead; when playing starts out of view, go there.
  let wasPlaying = false;
  $effect(() => {
    const at = playhead;
    if (at === null) {
      wasPlaying = false;
      return;
    }
    untrack(() => {
      const next =
        !wasPlaying && !inView(view, at)
          ? centerOn(view, at, durationSec)
          : followPlayhead(view, at, durationSec);
      wasPlaying = true;
      if (next.start !== view.start || next.span !== view.span) view = next;
    });
  });

  // A start picked elsewhere (the score, Preview bar, From the start): bring it into view.
  // Only a new pick: a sync edit (the drum lane dragged, a nudge) moves the start with the
  // bars, and must not scroll away from where it was made; nor does stopping.
  let shownStartFor = { at: NaN, bars: [] as number[] };
  $effect(() => {
    const at = startSec;
    const bars = barTimes;
    const was = shownStartFor;
    shownStartFor = { at, bars };
    if (bars !== was.bars || at === was.at) return;
    if (playhead !== null || !(durationSec > 0)) return;
    untrack(() => {
      if (!inView(view, at)) view = centerOn(view, at, durationSec);
    });
  });

  const timeAtX = (x: number) => view.start + (x / Math.max(1, width)) * view.span;
  const xOf = (t: number) => ((t - view.start) / view.span) * width;

  /** Source seconds at a pixel's left edge, `perPx` more each pixel. */
  const linear = (from: number, perPx: number) => (px: number) => from + px * perPx;

  /**
   * A waveform across `w` × `h` pixels: pixel `px` shows the source from `sourceAt(px)` to
   * `sourceAt(px + 1)` (seconds; null: nothing there), about `secPerPixel` of it.
   */
  function drawWave(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    sourceAt: (px: number) => number | null,
    secPerPixel: number,
    source: { peaks: Peaks; sampleRate: number } = { peaks, sampleRate },
    color = '#7aa7e0',
  ) {
    const rate = source.sampleRate;
    const level = levelFor(source.peaks, secPerPixel * rate);
    const data = new Int8Array(source.peaks.levels[level]!);
    const size = source.peaks.samplesPerPeak[level]!;
    const mid = h / 2;
    ctx.fillStyle = color;
    for (let px = 0; px < w; px++) {
      const from = sourceAt(px);
      if (from === null) continue;
      const to = sourceAt(px + 1) ?? from + secPerPixel;
      const a = Math.floor((from * rate) / size);
      const b = Math.max(a + 1, Math.floor((to * rate) / size));
      let min = 0;
      let max = 0;
      for (let k = Math.max(0, a); k < b && 2 * k + 1 < data.length; k++) {
        min = Math.min(min, data[2 * k]!);
        max = Math.max(max, data[2 * k + 1]!);
      }
      const top = mid - (max / 127) * mid;
      const bottom = mid - (min / 127) * mid;
      ctx.fillRect(px, top, 1, Math.max(1, bottom - top));
    }
  }

  function prepare(canvas: HTMLCanvasElement | undefined, h: number) {
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || width === 0 || !(durationSec > 0)) return null;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, h);
    return ctx;
  }

  // Detail: the part shown, every bar a line, numbered as often as there is room.
  $effect(() => {
    const ctx = prepare(detail, DETAIL_HEIGHT);
    if (!ctx || !(view.span > 0)) return;
    // The wave above the time scale, not under it.
    const perPx = view.span / width;
    drawWave(ctx, width, DETAIL_HEIGHT - SCALE_HEIGHT, linear(view.start, perPx), perPx);
    // The pauses' time, where the score waits for the recording.
    for (const gap of gaps) {
      if (gap.to < view.start || gap.from > view.start + view.span) continue;
      ctx.fillStyle = 'rgb(255 209 102 / 10%)';
      ctx.fillRect(xOf(gap.from), 0, xOf(gap.to) - xOf(gap.from), DETAIL_HEIGHT - SCALE_HEIGHT);
    }
    const bars = shownBars;
    const barSec = bars.length > 1 ? bars[1]! - bars[0]! : 0;
    ctx.font = '11px system-ui, sans-serif';
    // As far apart as the widest label needs ("3 (2/2)" is wider than "3").
    const widest = Math.max(0, ...bars.map((_, bar) => ctx.measureText(barName(bar)).width));
    const every = labelEvery(view, width, barSec, Math.max(28, widest + 10));
    bars.forEach((t, bar) => {
      if (t < view.start || t > view.start + view.span || t > durationSec) return;
      const at = Math.round(xOf(t)) + 0.5;
      ctx.fillStyle = barStrong(bar) ? '#e8e8e8' : 'rgb(232 232 232 / 40%)';
      ctx.fillRect(at, 0, 1, DETAIL_HEIGHT);
      if (bar % every === 0) {
        ctx.fillStyle = '#e8e8e8';
        ctx.fillText(barName(bar), at + 3, 12);
      }
    });
    if (inView(view, shownStart)) {
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(Math.round(xOf(shownStart)) - 1, 0, 2, DETAIL_HEIGHT);
    }
    // The time scale: a mark every `step` seconds, labelled m:ss(.s).
    const step = timeStep(view, width);
    const top = DETAIL_HEIGHT - SCALE_HEIGHT;
    ctx.fillStyle = 'rgb(16 20 30 / 80%)';
    ctx.fillRect(0, top, width, SCALE_HEIGHT);
    ctx.font = '10px system-ui, sans-serif';
    for (let k = Math.ceil(view.start / step); k * step <= view.start + view.span; k++) {
      const t = k * step;
      const at = Math.round(xOf(t)) + 0.5;
      ctx.fillStyle = 'rgb(232 232 232 / 70%)';
      ctx.fillRect(at, top, 1, 5);
      ctx.fillText(scaleLabel(t, step), at + 3, DETAIL_HEIGHT - 4);
    }
  });

  // The drum lane: the score's drums where the sync (or a drag) places them, with the bars.
  $effect(() => {
    const ctx = prepare(lane, LANE_HEIGHT);
    const l = shownLayout;
    const map = shownMap;
    if (!ctx || !drums || !l || !map || !(view.span > 0)) return;
    const perPx = view.span / width;
    // Each pixel's recording time placed in the track through the time map; a pause is empty.
    const sourceAt = (px: number) => {
      const t = view.start + px * perPx;
      if (gaps.some((g) => t >= g.from && t < g.to)) return null;
      return drums.leadSec + drums.secPerTick * map.tickAt(t);
    };
    drawWave(
      ctx,
      width,
      LANE_HEIGHT,
      sourceAt,
      (perPx * drums.secPerTick) / l.secPerTick,
      drums,
      '#e8a46a',
    );
    shownBars.forEach((t, bar) => {
      if (t < view.start || t > view.start + view.span) return;
      ctx.fillStyle = barStrong(bar) ? '#e8e8e8' : 'rgb(232 232 232 / 40%)';
      ctx.fillRect(Math.round(xOf(t)) + 0.5, 0, 1, LANE_HEIGHT);
    });
    ctx.font = '11px system-ui, sans-serif';
    // The count-in bar before bar 1: shaded and named, a guide to the recording's own count-in.
    const from = map.mediaAt(-l.measureTicks);
    const to = map.mediaAt(0);
    if (to > view.start && from < view.start + view.span) {
      const x0 = Math.max(0, xOf(from));
      ctx.fillStyle = 'rgb(255 255 255 / 6%)';
      ctx.fillRect(x0, 0, xOf(to) - x0, LANE_HEIGHT);
      ctx.fillStyle = 'rgb(232 232 232 / 40%)';
      ctx.fillRect(Math.round(xOf(from)) + 0.5, 0, 1, LANE_HEIGHT);
      ctx.fillStyle = '#e8e8e8';
      ctx.fillText('count-in', Math.max(x0, xOf(from)) + 4, LANE_HEIGHT - 6);
    }
    // Each pause: a split before its bar, the time it adds shaded (or the time it takes away).
    for (const span of pauseSpans(l)) {
      const left = Math.min(span.from, span.to);
      if (Math.max(span.from, span.to) < view.start || left > view.start + view.span) continue;
      if (span.sec > 0) {
        ctx.fillStyle = 'rgb(255 209 102 / 14%)';
        ctx.fillRect(xOf(span.from), 0, xOf(span.to) - xOf(span.from), LANE_HEIGHT);
      }
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(Math.round(xOf(span.to)) - 1, 0, 2, LANE_HEIGHT);
      ctx.fillText(pauseText(span.sec), xOf(left) + 4, LANE_HEIGHT - 6);
    }
  });

  // Overview: the whole recording and the start; the part shown is a box over it.
  $effect(() => {
    const ctx = prepare(overview, OVERVIEW_HEIGHT);
    if (!ctx) return;
    const perPx = durationSec / width;
    drawWave(ctx, width, OVERVIEW_HEIGHT, linear(0, perPx), perPx);
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(Math.round((startSec / durationSec) * width) - 1, 0, 2, OVERVIEW_HEIGHT);
  });

  // ---- pointer and wheel

  let press: { x: number; start: number; dragged: boolean } | null = null;
  /** Dragging the view: the time under the pointer is hidden meanwhile. */
  let dragging = $state(false);
  /** The pointer's x over the detail view (its time is shown there), or null. */
  let hoverX = $state<number | null>(null);
  /** The exact time last clicked: shown, and offered as bar 1. */
  let clicked = $state<number | null>(null);
  const hoverSec = $derived(
    hoverX === null ? null : Math.max(0, Math.min(durationSec, timeAtX(hoverX))),
  );
  const hoverText = $derived.by(() => {
    if (hoverSec === null) return '';
    const bar = barTimes.length && hoverSec >= barTimes[0]! ? barAt(barTimes, hoverSec) : null;
    return bar === null ? formatClock(hoverSec) : `${formatClock(hoverSec)} · bar ${barName(bar)}`;
  });

  function localX(event: MouseEvent, element = event.currentTarget as HTMLElement) {
    return event.clientX - element.getBoundingClientRect().left;
  }

  function onDetailDown(event: PointerEvent) {
    if (event.button !== 0) return;
    press = { x: localX(event), start: view.start, dragged: false };
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onDetailMove(event: PointerEvent) {
    hoverX = localX(event);
    if (!press) return;
    const dx = localX(event) - press.x;
    if (!press.dragged && Math.abs(dx) < DRAG_PX) return;
    press.dragged = true;
    dragging = true;
    view = clampView(
      { start: press.start - (dx / width) * view.span, span: view.span },
      durationSec,
    );
  }

  function onDetailUp(event: PointerEvent) {
    const was = press;
    press = null;
    dragging = false;
    if (!was || was.dragged) return;
    const t = timeAtX(localX(event));
    clicked = Math.max(0, Math.min(durationSec, t));
    if (event.altKey) onpicktime?.(Math.max(0, Math.min(durationSec, t)));
    else onpick?.(barAt(barTimes, t));
  }

  function onDetailDouble(event: MouseEvent) {
    if (event.altKey) return;
    onplay?.(barAt(barTimes, timeAtX(localX(event))));
  }

  /**
   * What a drag on the drum lane changes: everything (bar 1 moves), the tempo (Shift: the
   * spot grabbed moves, bar 1 stays), or the pause before a bar (Alt at a bar, or any drag
   * after a pause): that bar and everything after it move.
   */
  type LaneGrab =
    | { kind: 'shift' }
    | { kind: 'stretch'; grabbed: number }
    | { kind: 'pause'; tick: number; sec: number };
  let lanePress: { x: number; moved: boolean } | null = null;
  let laneGrab = $state.raw<LaneGrab | null>(null);

  function grabAt(t: number, event: PointerEvent, l: FixedLayout): LaneGrab {
    if (event.shiftKey) return { kind: 'stretch', grabbed: t };
    // Cmd on a Mac, Ctrl elsewhere, or Alt/Option: whichever the hand reaches for.
    if ((event.altKey || event.metaKey || event.ctrlKey) && baseMap) {
      // The bar nearest the pointer (never bar 1: moving that is a plain drag).
      const M = l.measureTicks;
      const bar = Math.min(Math.round(baseMap.tickAt(t) / M), barTimes.length - 1);
      if (bar < 1) return { kind: 'shift' };
      const tick = bar * M;
      return { kind: 'pause', tick, sec: l.pauses.find((p) => p.tick === tick)?.sec ?? 0 };
    }
    const part = partAt(l, t);
    return part ? { kind: 'pause', ...part } : { kind: 'shift' };
  }

  function onLaneDown(event: PointerEvent) {
    if (event.button !== 0 || !drums) return;
    const x = localX(event);
    lanePress = { x, moved: false };
    laneGrab = grabAt(timeAtX(x), event, drums.layout);
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  function onLaneMove(event: PointerEvent) {
    const grab = laneGrab;
    if (!lanePress || !grab || !drums) return;
    const dx = localX(event) - lanePress.x;
    if (!lanePress.moved && Math.abs(dx) < DRAG_PX) return;
    lanePress.moved = true;
    const dt = (dx / Math.max(1, width)) * view.span;
    const l = drums.layout;
    laneEdit =
      grab.kind === 'stretch'
        ? (stretchLayout(l, grab.grabbed, dt) ?? laneEdit)
        : grab.kind === 'pause'
          ? setPause(l, grab.tick, grab.sec + dt)
          : shiftLayout(l, dt);
  }

  function endLaneDrag() {
    lanePress = null;
    laneGrab = null;
    laneEdit = null;
  }

  function onLaneUp() {
    const edit = laneEdit;
    const moved = lanePress?.moved;
    endLaneDrag();
    if (edit && moved) onlanemove?.(edit);
  }

  /** A pause's length, signed: "+0.50 s", "−0.12 s". */
  function pauseText(sec: number, digits = 2) {
    return `${sec < 0 ? '−' : '+'}${Math.abs(sec).toFixed(digits)} s`;
  }

  /** While dragging: how far the drums moved, the tempo they now have, or the pause. */
  const laneChange = $derived.by(() => {
    const grab = laneGrab;
    if (!laneEdit || !drums || !grab) return null;
    if (grab.kind === 'stretch') {
      const bpm = (drums.bpm * drums.layout.secPerTick) / laneEdit.secPerTick;
      return `${drums.bpm} → ${(Math.round(bpm * 1000) / 1000).toString()} BPM`;
    }
    if (grab.kind === 'pause') {
      const sec = laneEdit.pauses.find((p) => p.tick === grab.tick)?.sec ?? 0;
      const bar = Math.round(grab.tick / laneEdit.measureTicks);
      return `Pause before bar ${barName(bar)}: ${pauseText(sec, 3)}`;
    }
    const ms = Math.round((laneEdit.firstDownbeatSec - drums.layout.firstDownbeatSec) * 1000);
    return `${ms >= 0 ? '+' : '−'}${Math.abs(ms)} ms`;
  });

  // Ctrl/⌘+scroll (and a trackpad pinch) zooms at the pointer; sideways scrolling, or
  // Shift+scroll, moves. A plain vertical scroll is left to the page.
  $effect(() => {
    const boxes = [detailBox, laneBox].filter((b): b is HTMLDivElement => !!b);
    const onwheel = (event: WheelEvent) => {
      const x = localX(event, event.currentTarget as HTMLElement);
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        view = zoomAt(view, Math.exp(-event.deltaY * 0.01), timeAtX(x), durationSec);
      } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault();
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        view = scrollBy(view, (delta / width) * view.span, durationSec);
      }
    };
    for (const box of boxes) box.addEventListener('wheel', onwheel, { passive: false });
    return () => {
      for (const box of boxes) box.removeEventListener('wheel', onwheel);
    };
  });

  let overviewPress = false;
  function overviewAt(event: PointerEvent) {
    const t = (localX(event) / Math.max(1, width)) * durationSec;
    view = centerOn(view, t, durationSec);
  }

  function zoom(factor: number) {
    // Around the playhead while playing, else the middle.
    const at = playhead ?? view.start + view.span / 2;
    view = zoomAt(view, factor, at, durationSec);
  }

  /** The bar start nearest the spot clicked (not bar 1), for "Add a pause before bar N". */
  const pauseBar = $derived.by(() => {
    const at = clicked;
    if (at === null || barTimes.length < 2) return null;
    let best = 0;
    barTimes.forEach((t, i) => {
      if (Math.abs(t - at) < Math.abs(barTimes[best]! - at)) best = i;
    });
    return best >= 1 ? best : null;
  });
  const pauseHere = $derived(
    pauseBar !== null &&
      !!drums?.layout.pauses.some((p) => p.tick === pauseBar * drums.layout.measureTicks),
  );
  const firstBar = $derived(barAt(barTimes, view.start));
  const lastBar = $derived(barAt(barTimes, view.start + view.span));
  const whole = $derived(view.span >= durationSec - 1e-6);
  const closest = $derived(view.span <= MIN_SPAN + 1e-6);
</script>

<div class="waveform" bind:clientWidth={width} data-testid="waveform">
  <div class="tools" role="group" aria-label="Waveform zoom">
    <button onclick={() => zoom(1 / 2)} disabled={whole} aria-label="Zoom out">−</button>
    <button onclick={() => zoom(2)} disabled={closest} aria-label="Zoom in">+</button>
    <button onclick={() => (view = wholeView(durationSec))} disabled={whole}>Whole song</button>
    <span class="muted" data-testid="waveform-range">
      {#if barTimes.length}Bars {barRange(firstBar, lastBar)}{/if}
    </span>
    {#if clicked !== null}
      <span class="clicked" data-testid="waveform-clicked">
        Clicked <strong>{formatClock(clicked)}</strong>
      </span>
      {#if onbarone}
        <button onclick={() => clicked !== null && onbarone(clicked)}>Make this bar 1</button>
      {/if}
      {#if onaddpause && pauseBar !== null}
        <button
          onclick={() => pauseBar !== null && onaddpause(pauseBar)}
          disabled={pauseHere}
          title="A pause before that bar moves it and everything after it"
        >
          Add a pause before bar {barName(pauseBar)}
        </button>
      {/if}
    {/if}
  </div>
  <!-- Clicking is a mouse shortcut: bars can also be picked on the score and in Preview bar. -->
  <div
    class="detail"
    bind:this={detailBox}
    data-testid="waveform-detail"
    role="presentation"
    onpointerdown={onDetailDown}
    onpointermove={onDetailMove}
    onpointerup={onDetailUp}
    onpointercancel={() => ((press = null), (dragging = false))}
    onpointerleave={() => (hoverX = null)}
    ondblclick={onDetailDouble}
  >
    <canvas
      bind:this={detail}
      style:height="{DETAIL_HEIGHT}px"
      aria-label="Waveform with the score's bars"
    ></canvas>
    {#if clicked !== null && inView(view, clicked)}
      <div class="clicked-line" style:left="{xOf(clicked)}px"></div>
    {/if}
    {#if playhead !== null && inView(view, playhead)}
      <div class="playhead" data-testid="playhead" style:left="{xOf(playhead)}px"></div>
    {/if}
    {#if hoverX !== null && hoverSec !== null && !dragging}
      <div class="hover-line" style:left="{hoverX}px"></div>
      <div
        class="hover-time"
        class:flip={hoverX > width - 140}
        data-testid="waveform-hover"
        style:left="{hoverX}px"
      >
        {hoverText}
      </div>
    {/if}
  </div>
  {#if drums}
    <!-- Dragging is a mouse aid: the first downbeat and tempo fields do the same. -->
    <div
      class="lane"
      class:dragging={laneEdit !== null}
      bind:this={laneBox}
      data-testid="drum-lane"
      role="presentation"
      onpointerdown={onLaneDown}
      onpointermove={onLaneMove}
      onpointerup={onLaneUp}
      onpointercancel={endLaneDrag}
      oncontextmenu={(e) => e.preventDefault()}
    >
      <canvas
        bind:this={lane}
        style:height="{LANE_HEIGHT}px"
        aria-label="The score's drums, placed by the sync"
      ></canvas>
      <!-- Short, at the top left: bar 1 is often just right of it. How to drag: Setup's hint. -->
      <span class="lane-label">
        {#if laneChange}
          <strong data-testid="drum-lane-change">{laneChange}</strong>
        {:else}
          Drums (score)
        {/if}
      </span>
    </div>
  {/if}
  <div
    class="overview"
    data-testid="waveform-overview"
    role="presentation"
    onpointerdown={(e) => {
      overviewPress = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      overviewAt(e);
    }}
    onpointermove={(e) => {
      if (overviewPress) overviewAt(e);
    }}
    onpointerup={() => (overviewPress = false)}
    onpointercancel={() => (overviewPress = false)}
  >
    <canvas bind:this={overview} style:height="{OVERVIEW_HEIGHT}px" aria-label="The whole recording"
    ></canvas>
    <div
      class="window"
      data-testid="waveform-window"
      style:left="{(view.start / durationSec) * 100}%"
      style:width="{(view.span / durationSec) * 100}%"
    ></div>
    {#if playhead !== null && playhead >= 0 && playhead <= durationSec}
      <div class="playhead thin" style:left="{(playhead / durationSec) * 100}%"></div>
    {/if}
  </div>
</div>

<style>
  .waveform {
    display: grid;
    gap: 0.35rem;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .tools button {
    padding: 0.15rem 0.6rem;
  }
  .tools .muted {
    margin-left: 0.35rem;
    font-variant-numeric: tabular-nums;
  }
  .detail,
  .overview {
    position: relative;
    background: #1b2130;
    border-radius: 6px;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .detail {
    cursor: pointer;
  }
  .overview {
    cursor: ew-resize;
  }
  .lane {
    position: relative;
    background: #221c18;
    border-radius: 6px;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    cursor: grab;
  }
  .lane.dragging {
    cursor: grabbing;
  }
  .lane-label {
    position: absolute;
    top: 3px;
    left: 6px;
    padding: 0 4px;
    border-radius: 3px;
    background: rgb(0 0 0 / 55%);
    color: #e8e8e8;
    font-size: 11px;
    pointer-events: none;
  }
  canvas {
    display: block;
    width: 100%;
  }
  .window {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgb(255 255 255 / 12%);
    outline: 1px solid rgb(255 255 255 / 55%);
    outline-offset: -1px;
    border-radius: 3px;
    pointer-events: none;
  }
  .playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: #ff6b6b;
    pointer-events: none;
  }
  .hover-line,
  .clicked-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    pointer-events: none;
  }
  .hover-line {
    background: rgb(255 255 255 / 45%);
  }
  .clicked-line {
    border-left: 1px dashed #fff;
  }
  .hover-time {
    position: absolute;
    top: 18px;
    margin-left: 6px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgb(0 0 0 / 75%);
    color: #fff;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  .hover-time.flip {
    transform: translateX(calc(-100% - 12px));
  }
  .clicked {
    margin-left: 0.5rem;
    font-variant-numeric: tabular-nums;
  }
  .playhead.thin {
    width: 1px;
    margin-left: 0;
  }
  .muted {
    color: var(--muted);
  }
</style>
