<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!--
  Song Setup (PLAN §3): the drum score, the audio track (add, listen, waveform with the
  score's bars), and the sync in fixed mode: original tempo (typed or tapped), first downbeat
  (typed, tapped while listening, nudged by 10 ms), and a preview of any bar with the click.
  Every edit is saved at once and heard at once, without stopping playback.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { AUDIO_ACCEPT, beatQuartersOf } from '../../core/bundle/recording';
  import { ImportError } from '../../core/bundle/import';
  import { arrangementOf } from '../../core/score/arrangement';
  import type { DrumTrack } from '../../core/playback/drumTrack';
  import {
    barCountText,
    barRangeText,
    barText,
    buildSequence,
    ordinal,
  } from '../../core/score/sequence';
  import { scoreTimeline } from '../../core/score/timeline';
  import type { Project } from '../../core/storage/project';
  import {
    barStartSec,
    barTiming,
    checkBpm,
    checkFirstDownbeat,
    nudged,
    TapTempo,
    withFirstDownbeat,
    withPauses,
    withTempo,
  } from '../../core/sync/edit';
  import { minPause, setPause, type FixedLayout } from '../../core/sync/pauses';
  import { fixedLayout, syncPausesOf, type SyncMap } from '../../core/sync/syncMap';
  import { songInfo } from '../library/format';
  import { library } from '../library.svelte';
  import { levelText, useWindowTitle } from '../windowTitle.svelte';
  import { playback } from '../playback.svelte';
  import { formatBytes, formatClock, formatDuration } from '../practice/format';
  import { loadRecording, withSync, type LoadedRecording } from '../practice/recording';
  import { songHref } from '../router.svelte';
  import { ALT, SPLIT } from '../keys';
  import Waveform from './Waveform.svelte';
  import type { Recording } from '../../core/storage/recordings';

  interface Props {
    id: string;
  }
  let { id }: Props = $props();

  let project = $state.raw<Project | null | undefined>(undefined);
  let loaded = $state.raw<LoadedRecording | null>(null);
  let busy = $state(false);
  let message = $state<string | null>(null);
  let playhead = $state<number | null>(null);
  /** Earlier sync maps, for Undo (this visit only). */
  let history = $state.raw<SyncMap[]>([]);
  let syncError = $state<string | null>(null);
  let saved = $state(false);
  let tapText = $state('');
  let previewBar = $state(1);
  const taps = new TapTempo();
  /** Saves run one after another, so the last edit is the one stored. */
  let saving: Promise<void> = Promise.resolve();

  useWindowTitle(() => [project?.title, levelText(project), project && 'Setup']);

  $effect(() => {
    const wanted = id;
    project = undefined;
    library.get(wanted).then(
      (p) => {
        if (wanted === id) project = p ?? null;
      },
      (e: unknown) => (message = `The song could not be loaded: ${(e as Error).message}`),
    );
  });

  const record = $derived(project?.score.record);
  const song = $derived(record ? arrangementOf(record) : null);
  const timeline = $derived(song ? scoreTimeline(song) : null);
  const activeId = $derived(project?.activeRecordingId ?? null);

  // The active recording, with its peaks and sync.
  $effect(() => {
    const p = project;
    const arrangement = song;
    void activeId;
    loaded = null;
    if (!p || !arrangement || !p.activeRecordingId) return;
    let current = true;
    library
      .recordings()
      .then((store) => loadRecording(store, p, arrangement))
      .then(
        (result) => {
          if (current) loaded = result;
        },
        (e: unknown) => (message = `The recording could not be loaded: ${(e as Error).message}`),
      );
    return () => (current = false);
  });

  // Here Play plays the recording with the click (no drums), to check it against the bars.
  // Loaded once per recording: a sync edit retimes the playing song instead (apply()).
  const recordingId = $derived(loaded?.recording.id ?? null);
  $effect(() => {
    if (!timeline) return;
    void recordingId;
    untrack(() => {
      playback.controller.load(timeline, loaded?.playback ?? null);
      playback.controller.setMix({ click: true, drums: false });
      // Bars are placed at the recording's own speed, with the click as loud as the song.
      playback.controller.setRate(1);
      playback.controller.setVolumes({ song: 1, drums: 1, click: 1 });
      // Placing bars wants the song as written, at once: no loop, no count-in.
      playback.controller.setLoop(null);
      playback.controller.setCountIn({ bars: 0 });
    });
    return () => playback.controller.stop();
  });

  $effect(() => playback.prefetch());

  const status = $derived(playback.snapshot.status);
  const playing = $derived(status === 'playing' || status === 'starting');
  // Play starts at a bar's start, or anywhere in one after Alt+click on the waveform.
  const startTick = $derived(playback.snapshot.startTick);
  const startBar = $derived(timeline ? Math.floor(startTick / timeline.measureTicks + 1e-6) : 0);
  const startInBar = $derived(
    timeline ? Math.abs(startTick - startBar * timeline.measureTicks) > 1 : false,
  );
  const startSec = $derived(loaded?.timeMap ? loaded.timeMap.mediaAt(startTick) : 0);
  const bars = $derived(timeline?.played.length ?? 0);
  /**
   * Bars numbered as the sheet writes them (the written bar, and the pass when its part
   * repeats), as in Practice; the recording runs through them in played order.
   */
  const sequence = $derived(song ? buildSequence(song) : null);
  const repeats = $derived(!!sequence && sequence.played.length > sequence.written.length);
  /** Played bar `i` (0-based) as the sheet numbers it: "3", or "3 (2/2)". */
  const barName = (i: number) => (sequence ? barText(sequence, i) : String(i + 1));
  const barCount = (i: number) => (sequence ? barCountText(sequence, i) : `${i + 1} / ${bars}`);
  /** Whether played bar `i` starts a line of the sheet (4 bars a line, each part on new lines). */
  const lineStart = (i: number) => {
    const at = sequence?.played[i];
    return at ? at.measure % 4 === 0 : i % 4 === 0;
  };
  /** The bar the timing line takes as its example: the 5th, or the last in a shorter song. */
  const example = $derived(Math.max(1, Math.min(5, bars)));
  const sync = $derived(loaded?.sync);

  // The drum lane: the score's drums as a waveform, once per score, placed by the sync.
  let drumTrack = $state.raw<DrumTrack | null>(null);
  $effect(() => {
    const t = timeline;
    drumTrack = null;
    if (!t) return;
    let current = true;
    playback.renderDrums(t).then(
      (track) => {
        if (current) drumTrack = track;
      },
      (e: unknown) => console.warn('Groove Mate: the drum lane could not be drawn:', e),
    );
    return () => (current = false);
  });
  /** Fixed tempo: the sync in ticks (tempo, first downbeat, pauses), for the drum lane. */
  const layout = $derived(
    sync?.mode === 'fixed' && song && project && loaded?.timeMap
      ? fixedLayout(sync, song, beatQuartersOf(project))
      : null,
  );
  const drumLane = $derived.by(() => {
    if (!drumTrack || !layout || !sync) return null;
    return {
      peaks: drumTrack.peaks,
      sampleRate: drumTrack.sampleRate,
      leadSec: drumTrack.leadSec,
      secPerTick: drumTrack.secPerTick,
      bpm: sync.originalBpm,
      layout,
    };
  });
  /** The pauses, by bar (1-based), for the list under the timing. */
  const pauseRows = $derived(
    layout?.pauses.map((p) => ({
      tick: p.tick,
      bar: Math.round(p.tick / layout.measureTicks) + 1,
      name: barName(Math.round(p.tick / layout.measureTicks)),
      sec: p.sec,
    })) ?? [],
  );
  /** Fixed tempo: a beat's and a bar's length, and where bar N starts. */
  const timing = $derived(
    sync?.mode === 'fixed' && timeline
      ? barTiming(sync, timeline.measureTicks / timeline.beatTicks)
      : null,
  );
  /** Where played bar `n` (1-based) starts: through the time map, pauses included. */
  const barStart = (n: number) => barTimes[n - 1] ?? (timing ? barStartSec(timing, n) : 0);
  /** Seconds to `digits` decimals, with a real minus sign. */
  const sec = (value: number, digits: number) =>
    (value < 0 ? '−' : '') + Math.abs(value).toFixed(digits);
  const beatsText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  const previewIndex = $derived(Math.max(0, Math.min(bars - 1, Math.round(previewBar) - 1)));
  const previewTime = $derived(
    timeline && loaded?.timeMap
      ? loaded.timeMap.mediaAt(previewIndex * timeline.measureTicks)
      : null,
  );
  const barTimes = $derived(
    timeline && loaded?.timeMap
      ? timeline.played.map((_, i) => loaded!.timeMap!.mediaAt(i * timeline.measureTicks))
      : [],
  );

  $effect(() => {
    const map = loaded?.timeMap;
    if (!playing || !map) {
      playhead = null;
      return;
    }
    let frame = requestAnimationFrame(function follow(now) {
      const position = playback.controller.positionAt(now);
      playhead = position ? map.mediaAt(position.tick) : null;
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  });

  async function addRecording(file: File | undefined) {
    if (!file || !project) return;
    busy = true;
    message = null;
    try {
      const added = await library.addRecording(project, file);
      project = added.project;
      message = added.copiedFrom
        ? `Added “${file.name}”. It is as long as “${added.copiedFrom}”, so it starts with that one’s sync: play it to check that bar 1 is in place.`
        : `Added “${file.name}”.`;
    } catch (e) {
      message =
        e instanceof ImportError
          ? e.message
          : `“${file.name}” could not be added: ${(e as Error).message}`;
    } finally {
      busy = false;
    }
  }

  /** The song's recordings (Phase 6D: e.g. the original and a drumless version). */
  let tracks = $state.raw<Recording[]>([]);
  $effect(() => {
    const p = project;
    void activeId;
    if (!p) return;
    library.recordingsOf(p).then(
      (list) => (tracks = list),
      () => (tracks = []),
    );
  });

  async function switchTrack(recordingId: string) {
    if (!project || recordingId === project.activeRecordingId) return;
    try {
      playback.controller.stop();
      history = [];
      project = await library.setActiveRecording(project, recordingId);
    } catch (e) {
      message = `The track could not be changed: ${(e as Error).message}`;
    }
  }

  async function removeRecording() {
    if (!project || !loaded) return;
    const { name, id: recordingId } = loaded.recording;
    if (!confirm(`Remove the recording “${name}” from this song?`)) return;
    try {
      playback.controller.stop();
      project = await library.removeRecording(project, recordingId);
      message = `Removed “${name}”.`;
    } catch (e) {
      message = `“${name}” could not be removed: ${(e as Error).message}`;
    }
  }

  /** Use an edited sync map: heard at once (retime), saved, undoable. */
  function apply(next: SyncMap, { undoable = true } = {}) {
    const current = loaded;
    if (!current?.sync || !project || !song) return;
    if (undoable) history = [...history, current.sync].slice(-50);
    syncError = null;
    loaded = withSync(current, next, project, song);
    if (loaded.playback) playback.controller.retime(loaded.playback);
    saved = false;
    saving = saving
      .then(() => library.saveSync(next))
      .then(
        () => {
          saved = true;
        },
        (e: unknown) => {
          syncError = `The sync could not be saved: ${(e as Error).message}`;
        },
      );
  }

  function undo() {
    const previous = history.at(-1);
    if (!previous || !loaded?.sync) return;
    history = history.slice(0, -1);
    apply({ ...previous, updatedAt: Date.now() }, { undoable: false });
  }

  function setTempo(value: string) {
    if (!sync) return;
    const bpm = Number(value);
    const problem = value.trim() === '' ? 'Enter the tempo.' : checkBpm(bpm);
    if (problem) syncError = problem;
    else if (bpm !== sync.originalBpm) apply(withTempo(sync, bpm, Date.now()));
  }

  function setFirstDownbeat(value: string) {
    if (!sync || !loaded) return;
    const sec = Number(value);
    const duration = loaded.recording.durationSec;
    const problem =
      value.trim() === '' ? 'Enter the first downbeat.' : checkFirstDownbeat(sec, duration);
    if (problem) syncError = problem;
    else if (sec !== sync.firstDownbeatSec) {
      apply(withFirstDownbeat(sync, sec, duration, Date.now()));
    }
  }

  /** The spot clicked on the waveform is where the score's bar 1 starts; play from there. */
  function makeBarOne(clicked: number) {
    if (!sync || !loaded) return;
    // The time shown: to the millisecond.
    const sec = Math.round(clicked * 1000) / 1000;
    const duration = loaded.recording.durationSec;
    const problem = checkFirstDownbeat(sec, duration);
    if (problem) {
      syncError = problem;
      return;
    }
    apply(withFirstDownbeat(sync, sec, duration, Date.now()));
    playback.controller.seekMeasure(0);
  }

  /**
   * The drum lane dragged into place (or a pause edited): one undoable edit of the first
   * downbeat, tempo and pauses.
   */
  function moveLane(next: FixedLayout) {
    if (!sync || !loaded || !layout || !song) return;
    const duration = loaded.recording.durationSec;
    // To the millisecond and 1/1000 BPM, as typed values are. A stretch or a pause leaves bar
    // 1 where it is, to the microsecond (B taps are that fine).
    const moved = Math.abs(next.firstDownbeatSec - layout.firstDownbeatSec) > 1e-9;
    const sec = moved ? Math.round(next.firstDownbeatSec * 1000) / 1000 : sync.firstDownbeatSec;
    const sameTempo = Math.abs(next.secPerTick / layout.secPerTick - 1) < 1e-12;
    const bpm = sameTempo
      ? sync.originalBpm
      : Math.round(((sync.originalBpm * layout.secPerTick) / next.secPerTick) * 1000) / 1000;
    const problem = checkBpm(bpm) ?? checkFirstDownbeat(sec, duration);
    if (problem) {
      syncError = problem;
      return;
    }
    // A changed pause to the millisecond, never shortening a bar past what setPause allowed;
    // the others as they are.
    const least = Math.ceil(minPause(next) * 1000) / 1000;
    const pauses = next.pauses.map((p) =>
      layout.pauses.some((q) => q.tick === p.tick && q.sec === p.sec)
        ? p
        : { ...p, sec: Math.max(least, Math.round(p.sec * 1000) / 1000) },
    );
    const samePauses =
      pauses.length === layout.pauses.length &&
      pauses.every((p, i) => p.tick === layout.pauses[i]!.tick && p.sec === layout.pauses[i]!.sec);
    const now = Date.now();
    let edited = sync;
    if (bpm !== edited.originalBpm) edited = withTempo(edited, bpm, now);
    if (sec !== edited.firstDownbeatSec) edited = withFirstDownbeat(edited, sec, duration, now);
    if (!samePauses) {
      const rounded = { ...next, pauses: pauses.filter((p) => p.sec !== 0) };
      edited = withPauses(edited, syncPausesOf(rounded, buildSequence(song)), now);
    }
    if (edited !== sync) apply(edited);
  }

  /** A new pause's length: a start, to drag or type over. */
  const NEW_PAUSE_SEC = 0.5;

  /** "Add a pause before bar N" (the bar nearest the spot clicked): one undoable edit. */
  function addPause(bar: number) {
    if (!layout || bar < 1) return;
    const tick = bar * layout.measureTicks;
    if (layout.pauses.some((p) => p.tick === tick)) return;
    moveLane(setPause(layout, tick, NEW_PAUSE_SEC));
  }

  /** A pause's length typed in the list (seconds; 0 or empty removes it). */
  function editPause(tick: number, value: string) {
    if (!layout) return;
    const sec = value.trim() === '' ? 0 : Number(value);
    if (!Number.isFinite(sec)) {
      syncError = 'A pause must be a number of seconds.';
      return;
    }
    moveLane(setPause(layout, tick, sec));
  }

  function nudge(steps: number) {
    if (sync && loaded) apply(nudged(sync, steps, loaded.recording.durationSec, Date.now()));
  }

  /** A tap: `timeStamp` of the key or pointer event (the performance clock, in ms). */
  function tapTempo(timeStamp: number) {
    taps.tap(timeStamp / 1000);
    const bpm = taps.bpm;
    if (bpm === null) {
      tapText = `Tap ${TapTempo.MIN_TAPS - taps.count} more…`;
      return;
    }
    tapText = `${bpm} BPM from ${taps.count} taps`;
    if (sync && bpm !== sync.originalBpm && !checkBpm(bpm)) {
      apply(withTempo(sync, bpm, Date.now()), { undoable: taps.count === TapTempo.MIN_TAPS });
    }
  }

  /** Bar 1 is where the recording is heard at this tap (while it plays). */
  function tapFirstDownbeat(timeStamp: number) {
    if (!sync || !loaded) return;
    const heard = playback.controller.heardMediaAt(timeStamp);
    if (heard === null) {
      syncError = 'Play the recording, then tap B on the first beat of bar 1 as you hear it.';
      return;
    }
    const duration = loaded.recording.durationSec;
    const sec = Math.max(0, Math.min(duration, heard));
    apply(withFirstDownbeat(sync, sec, duration, Date.now()));
  }

  /**
   * Play the preview bar with the click: does the click meet the music there? From a bar
   * before it (or the recording's start), so the music leads in: started on the bar itself,
   * music and click would begin together and always sound in time, however wrong the sync.
   */
  function preview() {
    const map = loaded?.timeMap;
    if (!map || !timeline) return;
    const start = map.mediaAt(previewIndex * timeline.measureTicks);
    const bar = map.mediaAt((previewIndex + 1) * timeline.measureTicks) - start;
    playback.controller.seekMedia(Math.max(0, start - bar));
    if (!playing) void playback.controller.play();
  }

  function fromStart() {
    playback.controller.seekMedia(0);
    if (!playing) void playback.controller.play();
  }

  /**
   * The tap buttons act on pointerdown (its time is the tap), and on click only from the
   * keyboard (detail 0), where the click is the key press.
   */
  const onTap = (fn: (timeStamp: number) => void) => ({
    onpointerdown: (e: PointerEvent) => {
      if (e.button === 0) fn(e.timeStamp);
    },
    onclick: (e: MouseEvent) => {
      if (e.detail === 0) fn(e.timeStamp);
    },
  });

  function onkeydown(event: KeyboardEvent) {
    const target = event.target;
    const typing =
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        !['checkbox', 'radio', 'button'].includes(target.type));
    if (typing || event.repeat) return;
    const command = event.metaKey || event.ctrlKey;
    if (command && !event.shiftKey && event.key.toLowerCase() === 'z' && history.length) {
      event.preventDefault();
      undo();
      return;
    }
    if (command) return;
    if (event.key === ' ') {
      if (target instanceof HTMLElement) target.blur();
      event.preventDefault();
      playback.playStop();
    } else if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      nudge(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.altKey) {
      return;
    } else if (event.code === 'KeyT') {
      tapTempo(event.timeStamp);
    } else if (event.code === 'KeyB') {
      tapFirstDownbeat(event.timeStamp);
    }
  }
</script>

<svelte:window {onkeydown} />

<main class="setup">
  <header>
    <a class="back" href={songHref(id)}>← Score</a>
    {#if project}
      <h1>
        {project.title}
        <span class="muted">{project.group ? `· Level ${project.group.level} ` : ''}· Setup</span>
      </h1>
    {/if}
  </header>

  {#if project === null}
    <p class="message" role="alert">
      This song is not in the library. <a href="#/">Back to My Songs</a>
    </p>
  {:else if project}
    {#if message}
      <p class="message" role="status">{message}</p>
    {/if}
    {#if playback.snapshot.error}
      <p class="message error" role="alert">{playback.snapshot.error}</p>
    {/if}

    <section aria-labelledby="score-title">
      <h2 id="score-title">Drum score</h2>
      <p>{songInfo(project)}</p>
    </section>

    <section aria-labelledby="audio-title">
      <h2 id="audio-title">Audio track</h2>
      {#if tracks.length > 1}
        <label class="track">
          <span>Track</span>
          <select
            aria-label="Track"
            value={project.activeRecordingId}
            onchange={(e) => switchTrack(e.currentTarget.value)}
          >
            {#each tracks as track (track.id)}
              <option value={track.id}>{track.name}</option>
            {/each}
          </select>
          <span class="muted">Each track has its own sync below.</span>
        </label>
      {/if}
      {#if loaded}
        <dl class="facts" data-testid="recording-info">
          <dt>File</dt>
          <dd>{loaded.recording.name}</dd>
          <dt>Length</dt>
          <dd>{formatDuration(loaded.recording.durationSec)}</dd>
          <dt>Size</dt>
          <dd>{formatBytes(loaded.recording.byteLength)}</dd>
          <dt>Channels</dt>
          <dd>
            {loaded.recording.channels === 1
              ? 'mono'
              : loaded.recording.channels === 2
                ? 'stereo'
                : loaded.recording.channels}
          </dd>
        </dl>
        {#if loaded.peaks}
          <Waveform
            peaks={loaded.peaks}
            durationSec={loaded.recording.durationSec}
            sampleRate={loaded.recording.sampleRate}
            {barTimes}
            {barName}
            barStrong={lineStart}
            barRange={(from, to) =>
              sequence ? barRangeText(sequence, from, to) : `${from + 1}–${to + 1}`}
            {playhead}
            {startSec}
            onpick={(bar) => playback.controller.seekMeasure(bar)}
            onplay={(bar) => {
              playback.controller.seekMeasure(bar);
              if (!playing) void playback.controller.play();
            }}
            onpicktime={(sec) => playback.controller.seekMedia(sec)}
            onbarone={sync?.mode === 'fixed' ? makeBarOne : undefined}
            onaddpause={layout ? addPause : undefined}
            drums={drumLane}
            onlanemove={moveLane}
          />
        {/if}
        <div class="transport" role="group" aria-label="Playback">
          <button
            class="play"
            onclick={() => playback.playStop()}
            disabled={!timeline || status === 'empty'}
            aria-label={playing ? 'Stop' : 'Play'}
          >
            {playing ? '■' : '▶'}
          </button>
          <span data-testid="bar-indicator">
            {startTick < 0
              ? 'Before bar 1'
              : startInBar
                ? `In bar ${barCount(startBar)}, at ${formatClock(startSec)}`
                : `Bar ${barCount(startBar)}`}
          </span>
          <button onclick={fromStart}>From the start</button>
          <span class="muted">
            Or click a bar on the waveform to start there; double-click plays from it,
            <kbd>{ALT}</kbd>+click starts at that exact spot. Where the drums should come in, click
            and press <em>Make this bar 1</em>. Or drag the orange drum lane until its hits sit
            under the recording's; <kbd>Shift</kbd>+drag a later bar to fit the tempo. Where the
            recording drifts away (a held chord, a break), <kbd>{SPLIT}</kbd>+drag that bar on the
            drum lane: the drums split there, and only that bar and the ones after it move. Then a
            plain drag on that later part moves it alone.
          </span>
          <button class="remove" onclick={removeRecording}>Remove recording</button>
        </div>
        <label class="file another" class:busy>
          <input
            type="file"
            accept={AUDIO_ACCEPT}
            data-testid="another-audio-file"
            disabled={busy}
            onchange={(e) => {
              void addRecording(e.currentTarget.files?.[0]);
              e.currentTarget.value = '';
            }}
          />
          {busy ? 'Reading the recording…' : 'Add another track…'}
        </label>
        <p class="muted small">
          Another version of the song, such as one without drums. In practice you can switch between
          them.
        </p>
        {#if loaded.problem}
          <p class="message error" role="alert">{loaded.problem}</p>
        {/if}
      {:else if project.activeRecordingId}
        <p class="muted">Loading the recording…</p>
      {:else}
        <p>
          Add the song’s recording to practise along with it. It stays on this device; MP3, WAV and
          M4A work in every browser.
        </p>
        <label class="file" class:busy>
          <input
            type="file"
            accept={AUDIO_ACCEPT}
            data-testid="audio-file"
            disabled={busy}
            onchange={(e) => {
              void addRecording(e.currentTarget.files?.[0]);
              e.currentTarget.value = '';
            }}
          />
          {busy ? 'Reading the recording…' : 'Add a recording…'}
        </label>
      {/if}
    </section>

    {#if loaded && sync}
      <section aria-labelledby="sync-title" class="sync">
        <h2 id="sync-title">Synchronization</h2>
        <p data-testid="sync-info">
          Bar 1 at {formatClock(sync.firstDownbeatSec)}, {sync.originalBpm} beats a minute ({sync.mode ===
          'fixed'
            ? 'fixed tempo'
            : 'anchors'}).
        </p>
        {#if timing}
          <ul class="timing" data-testid="bar-timing" aria-label="Bar timing">
            <li>1 beat = 60 ÷ {sync.originalBpm} ≈ <strong>{sec(timing.beatSec, 4)} s</strong></li>
            <li>
              1 bar = {beatsText(timing.beatsPerBar)} × {sec(timing.beatSec, 4)} ≈
              <strong>{sec(timing.barSec, 4)} s</strong>
            </li>
            {#if repeats}
              <!-- N counts the bars as the recording plays them, repeats included. -->
              <li>
                The Nth bar played (repeats counted) starts at <strong>
                  {sec(timing.firstDownbeatSec, 3)} + (N − 1) × {sec(timing.barSec, 4)} s
                </strong>{pauseRows.length ? ' + the pauses before it' : ''}
                — e.g. the {ordinal(example)}, bar {barName(example - 1)}, at {formatClock(
                  barStart(example),
                )}{bars >= 50
                  ? `; the 50th, bar ${barName(49)}, at ${formatClock(barStart(50))}`
                  : ''}.
              </li>
            {:else}
              <li>
                Bar N starts at <strong>
                  {sec(timing.firstDownbeatSec, 3)} + (N − 1) × {sec(timing.barSec, 4)} s
                </strong>{pauseRows.length ? ' + the pauses before it' : ''}
                — e.g. bar {example} at {formatClock(barStart(example))}{bars >= 50
                  ? `, bar 50 at ${formatClock(barStart(50))}`
                  : ''}.
              </li>
            {/if}
          </ul>
        {/if}
        {#if pauseRows.length}
          <ul class="pauses" data-testid="pauses" aria-label="Pauses">
            {#each pauseRows as row (row.tick)}
              <li>
                <label>
                  Pause before bar {row.name} (s)
                  <input
                    type="number"
                    step="0.001"
                    value={row.sec}
                    data-testid="pause-{row.bar}"
                    onchange={(e) => editPause(row.tick, e.currentTarget.value)}
                  />
                </label>
                <button
                  onclick={() => editPause(row.tick, '0')}
                  aria-label="Remove the pause before bar {row.name}"
                  title="Remove"
                >
                  ✕
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if sync.mode === 'anchors'}
          <p class="muted">
            This recording is synced bar by bar (anchors). Editing anchors comes in a later version.
          </p>
        {:else}
          <div class="tools">
            <label>
              Original BPM
              <input
                type="number"
                step="0.01"
                min="20"
                max="400"
                value={sync.originalBpm}
                data-testid="bpm"
                onchange={(e) => setTempo(e.currentTarget.value)}
              />
            </label>
            <button {...onTap(tapTempo)} data-testid="tap-tempo">Tap tempo <kbd>T</kbd></button>
            <span class="muted" data-testid="tap-result" aria-live="polite">{tapText}</span>
          </div>
          <div class="tools">
            <label>
              First downbeat (s)
              <input
                type="number"
                step="0.001"
                value={sync.firstDownbeatSec}
                data-testid="first-downbeat"
                onchange={(e) => setFirstDownbeat(e.currentTarget.value)}
              />
            </label>
            <button onclick={() => nudge(-1)} aria-label="10 ms earlier" title="Alt+←">
              −10 ms
            </button>
            <button onclick={() => nudge(1)} aria-label="10 ms later" title="Alt+→">+10 ms</button>
            <button {...onTap(tapFirstDownbeat)} disabled={!playing} data-testid="set-downbeat">
              Set first downbeat <kbd>B</kbd>
            </button>
          </div>
          <p class="muted hint">
            Tap tempo: tap <kbd>T</kbd> along with the beat. First downbeat: play
            <em>from the start</em>, then tap <kbd>B</kbd> on the first beat of bar 1, and nudge it
            with <kbd>{ALT}</kbd>+<kbd>←</kbd>/<kbd>→</kbd>.
          </p>
          <div class="tools">
            <label>
              {repeats ? 'Preview bar, counted with repeats' : 'Preview bar'}
              <input type="number" min="1" max={bars} step="1" bind:value={previewBar} />
            </label>
            <span data-testid="preview-time">
              {#if previewTime !== null}
                {repeats
                  ? `The ${ordinal(previewIndex + 1)} bar played, bar ${barName(previewIndex)},`
                  : `Bar ${previewIndex + 1}`} starts at {formatClock(previewTime)} in the recording.
                Preview plays from a bar before it, so the music leads in to the click (before bar 1:
                a bar of count-in clicks).
              {/if}
            </span>
            <button onclick={preview} data-testid="preview">Preview with click</button>
          </div>
        {/if}
        {#if syncError}
          <p class="message error" role="alert">{syncError}</p>
        {/if}
        <div class="actions">
          <button onclick={undo} disabled={history.length === 0}>Undo</button>
          <span class="muted" data-testid="sync-saved">{saved ? 'Saved' : ''}</span>
          <a class="practice" href={songHref(id)}>Save &amp; Practice</a>
        </div>
      </section>
    {/if}
  {/if}
</main>

<style>
  .setup {
    max-width: 1100px;
    margin: 0 auto;
    padding: 1rem 1.5rem 2rem;
  }
  header {
    display: flex;
    align-items: baseline;
    gap: 1rem;
  }
  .back {
    color: var(--muted);
    text-decoration: none;
  }
  h1 {
    margin: 0.25rem 0 1rem;
    font-size: 1.25rem;
  }
  h2 {
    font-size: 1rem;
    margin: 0 0 0.5rem;
  }
  section {
    background: var(--card);
    border-radius: 8px;
    padding: 1rem;
    margin-bottom: 1rem;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.25rem 1rem;
    margin: 0 0 0.75rem;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
  }
  .transport {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
  .timing {
    margin: 0.25rem 0 0.75rem;
    padding: 0.5rem 0.75rem 0.5rem 1.75rem;
    border-radius: 6px;
    background: rgb(255 255 255 / 4%);
    font-variant-numeric: tabular-nums;
    line-height: 1.6;
  }
  .pauses {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 1rem;
    margin: 0 0 0.75rem;
    padding: 0;
    list-style: none;
  }
  .pauses li {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .pauses input {
    width: 6rem;
  }
  .transport .play {
    min-width: 2.75rem;
  }
  [data-testid='bar-indicator'] {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .remove {
    margin-left: auto;
  }
  .file input {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  .file {
    display: inline-block;
    padding: 0.5rem 1rem;
    border-radius: 8px;
    background: var(--accent);
    color: #fff;
    cursor: pointer;
  }
  .file.another {
    margin-top: 1rem;
    background: var(--raised);
    border: 1px solid var(--line);
    color: var(--text);
  }
  .small {
    font-size: 0.85rem;
    margin: 0.4rem 0 0;
  }
  .track {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    margin-bottom: 0.75rem;
  }
  .track select {
    font: inherit;
    color: var(--text);
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0.3rem 0.5rem;
  }
  .file.busy {
    opacity: 0.6;
    cursor: progress;
  }
  .message {
    background: var(--card);
    border-left: 3px solid var(--accent);
    padding: 0.5rem 0.75rem;
    border-radius: 4px;
  }
  .message.error {
    border-left-color: #ff6b6b;
  }
  .muted {
    color: var(--muted);
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
    margin: 0.5rem 0;
  }
  .tools input {
    width: 7rem;
    margin-left: 0.4rem;
  }
  .hint {
    font-size: 0.875rem;
  }
  kbd {
    font: inherit;
    font-size: 0.75rem;
    padding: 0 0.3rem;
    border: 1px solid var(--muted);
    border-radius: 3px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
  .practice {
    margin-left: auto;
    padding: 0.4rem 0.9rem;
    border-radius: 8px;
    background: var(--accent);
    color: #fff;
    text-decoration: none;
  }
</style>
