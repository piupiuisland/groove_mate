<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!--
  Song Setup (PLAN §3): the drum score, the audio track (add, listen, waveform with the
  score's bars), and the sync. Editing the sync (tempo, first downbeat, tap tempo) comes next.
-->
<script lang="ts">
  import { AUDIO_ACCEPT } from '../../core/bundle/recording';
  import { ImportError } from '../../core/bundle/import';
  import { arrangementOf } from '../../core/score/arrangement';
  import { scoreTimeline } from '../../core/score/timeline';
  import type { Project } from '../../core/storage/project';
  import { songInfo } from '../library/format';
  import { library } from '../library.svelte';
  import { playback } from '../playback.svelte';
  import { formatBytes, formatDuration } from '../practice/format';
  import { loadRecording, type LoadedRecording } from '../practice/recording';
  import { songHref } from '../router.svelte';
  import Waveform from './Waveform.svelte';

  interface Props {
    id: string;
  }
  let { id }: Props = $props();

  let project = $state.raw<Project | null | undefined>(undefined);
  let loaded = $state.raw<LoadedRecording | null>(null);
  let busy = $state(false);
  let message = $state<string | null>(null);
  let playhead = $state<number | null>(null);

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

  // Here Play plays the recording (with the click), to check it against the bars.
  $effect(() => {
    if (!timeline) return;
    playback.controller.load(timeline, loaded?.playback ?? null);
    return () => playback.controller.stop();
  });

  $effect(() => playback.prefetch());

  const status = $derived(playback.snapshot.status);
  const playing = $derived(status === 'playing' || status === 'starting');
  const startBar = $derived(
    timeline ? Math.round(playback.snapshot.startTick / timeline.measureTicks) : 0,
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
      project = await library.addRecording(project, file);
      message = `Added “${file.name}”.`;
    } catch (e) {
      message =
        e instanceof ImportError
          ? e.message
          : `“${file.name}” could not be added: ${(e as Error).message}`;
    } finally {
      busy = false;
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

  function onkeydown(event: KeyboardEvent) {
    const target = event.target;
    const typing =
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        !['checkbox', 'radio', 'button'].includes(target.type));
    if (typing || event.key !== ' ' || event.metaKey || event.ctrlKey) return;
    if (target instanceof HTMLElement) target.blur();
    event.preventDefault();
    playback.toggle();
  }
</script>

<svelte:window {onkeydown} />

<main class="setup">
  <header>
    <a class="back" href={songHref(id)}>← Score</a>
    {#if project}
      <h1>{project.title} <span class="muted">· Setup</span></h1>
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
            {playhead}
            {startBar}
            onpick={(bar) => playback.controller.seekMeasure(bar)}
          />
        {/if}
        <div class="transport" role="group" aria-label="Playback">
          <button
            class="play"
            onclick={() => playback.toggle()}
            disabled={!timeline || status === 'empty'}
            aria-label={playing ? 'Stop' : 'Play'}
          >
            {playing ? '■' : '▶'}
          </button>
          <span data-testid="bar-indicator">
            Bar {startBar + 1} / {timeline?.played.length ?? 0}
          </span>
          <span class="muted">Pick a bar on the waveform to start there.</span>
          <button class="remove" onclick={removeRecording}>Remove recording</button>
        </div>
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

    {#if loaded?.sync}
      <section aria-labelledby="sync-title">
        <h2 id="sync-title">Synchronization</h2>
        <p data-testid="sync-info">
          Bar 1 at {loaded.sync.firstDownbeatSec.toFixed(2)} s, {loaded.sync.originalBpm} beats a minute
          ({loaded.sync.mode === 'fixed' ? 'fixed tempo' : 'anchors'}). Setting the tempo and the
          first downbeat comes with the sync tools.
        </p>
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
  .transport .play {
    min-width: 2.75rem;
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
</style>
