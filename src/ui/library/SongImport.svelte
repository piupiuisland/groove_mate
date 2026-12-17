<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  // Import from a `.groovemate` file (DATA_FORMAT §6): one song, or a whole-library backup.
  import { SvelteMap } from 'svelte/reactivity';
  import { matchAudio, type AudioMatch, type ReadFile } from '../../core/bundle/bundle';
  import { AUDIO_ACCEPT, decodeInBrowser } from '../../core/bundle/recording';
  import {
    pairAudio,
    restoreSong,
    type PickedAudio,
    type RestoredSong,
  } from '../../core/bundle/restore';
  import { sha256 } from '../../core/storage/project';
  import type { Recording } from '../../core/storage/recordings';
  import { library } from '../library.svelte';
  import { formatDuration } from '../practice/format';

  interface Props {
    file: ReadFile;
    /** The file's name, for the title. */
    source: string;
    ondone: (message: string) => void;
    oncancel: () => void;
  }
  let { file, source, ondone, oncancel }: Props = $props();

  const songs = $derived(file.kind === 'song' ? [file.song] : file.songs);
  const existing = $derived(new Set(library.projects.map((p) => p.id)));
  const isDuplicate = (i: number) => {
    const id = songs[i]?.info.id;
    return !!id && existing.has(id);
  };
  const duplicates = $derived(songs.filter((_s, i) => isDuplicate(i)).length);
  const importable = $derived(songs.filter((s) => s.check.record).length);
  /** For songs already in the library: replace them, or keep both (new ids). */
  let choice = $state<'both' | 'replace'>('both');

  /** The audio the user picked for a recording without it, and how it compares. */
  interface Pick extends PickedAudio {
    match: AudioMatch;
    durationSec: number;
  }
  const picks = new SvelteMap<string, Pick>();
  const key = (song: number, recording: Recording) => `${song}:${recording.id}`;
  let picking: { song: number; recording: Recording } | null = null;
  let audioInput: HTMLInputElement;
  let pickError = $state<string | null>(null);
  let manyInput: HTMLInputElement;
  /** "Pick audio files…": reading them, then what was found. */
  let matching = $state(false);
  let matched = $state<string | null>(null);

  /**
   * Recordings on this device, by their audio's fingerprint: a recording without its audio in
   * the file, but already here (a song exported from this library, say), uses that audio.
   */
  let onDevice = $state.raw(new Map<string, Recording>());
  $effect(() => {
    void library.recordingsBySha().then((found) => (onDevice = found));
  });
  const here = (recording: Recording) => onDevice.get(recording.sha256);

  /** The recordings without audio in the file nor on this device, each with its key. */
  const wanted = $derived(
    songs.flatMap((song, i) =>
      song.recordings
        .filter((r) => !r.audio && !here(r.recording))
        .map(({ recording }) => ({ key: key(i, recording), recording })),
    ),
  );

  /**
   * Many audio files at once: each goes to the recording with the same bytes, or the same name
   * and length (within half a second). The others keep their own "Pick your copy…".
   */
  async function pickedMany(chosen: File[]) {
    matching = true;
    matched = null;
    pickError = null;
    try {
      // One at a time, keeping only the fingerprint: 50 songs' MP3s are not all held at once.
      const files: { file: File; name: string; sha256: string }[] = [];
      for (const f of chosen) {
        files.push({ file: f, name: f.name, sha256: await sha256(await f.arrayBuffer()) });
      }
      const open = wanted.filter((w) => !picks.has(w.key));
      const { exact, byName } = pairAudio(open, files);
      for (const [k, index] of exact) {
        const w = open.find((o) => o.key === k)!;
        const f = files[index]!;
        picks.set(k, {
          bytes: await f.file.arrayBuffer(),
          name: f.name,
          type: f.file.type,
          match: 'exact',
          durationSec: w.recording.durationSec,
        });
      }
      for (const [k, index] of byName) {
        const w = open.find((o) => o.key === k)!;
        const f = files[index]!;
        const bytes = await f.file.arrayBuffer();
        const decoded = await decodeInBrowser(bytes.slice(0)).catch(() => null);
        if (!decoded) continue;
        const match = matchAudio(w.recording, {
          sha256: f.sha256,
          durationSec: decoded.durationSec,
        });
        if (match === 'different') continue;
        picks.set(k, {
          bytes,
          name: f.name,
          type: f.file.type,
          match,
          durationSec: decoded.durationSec,
        });
      }
      const found = open.filter((w) => picks.has(w.key)).length;
      const left = wanted.length - wanted.filter((w) => picks.has(w.key)).length;
      matched =
        `Found ${found} of ${plural(open.length, 'recording')} in ${plural(files.length, 'file')}.` +
        (left
          ? ` ${left} still without audio: pick ${left === 1 ? 'its copy' : 'their copies'} below.`
          : '');
    } catch (e) {
      pickError = `The files could not be read: ${(e as Error).message}`;
    } finally {
      matching = false;
    }
  }

  let busy = $state(false);
  let error = $state<string | null>(null);
  let dialog: HTMLDialogElement;
  $effect(() => {
    dialog.showModal();
  });

  function pickFor(song: number, recording: Recording) {
    picking = { song, recording };
    pickError = null;
    audioInput.click();
  }

  async function picked(chosen: File) {
    const target = picking;
    if (!target) return;
    try {
      const bytes = await chosen.arrayBuffer();
      const decoded = await decodeInBrowser(bytes.slice(0)).catch(() => null);
      if (!decoded) {
        pickError = `“${chosen.name}” can't be played in this browser. MP3, WAV and M4A work everywhere.`;
        return;
      }
      const actual = { sha256: await sha256(bytes), durationSec: decoded.durationSec };
      picks.set(key(target.song, target.recording), {
        bytes,
        name: chosen.name,
        type: chosen.type,
        match: matchAudio(target.recording, actual),
        durationSec: decoded.durationSec,
      });
    } catch (e) {
      pickError = `“${chosen.name}” could not be read: ${(e as Error).message}`;
    }
  }

  async function confirm() {
    busy = true;
    error = null;
    try {
      const restored: RestoredSong[] = [];
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built here, never shown
      const replace = new Set<string>();
      const leftOut: string[] = [];
      // Kept as new songs: their levels get one new group, apart from the ones here.
      const groups = new Map<string, string>();
      for (const [i, song] of songs.entries()) {
        const duplicate = isDuplicate(i);
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built here, never shown
        const mine = new Map<string, PickedAudio>();
        for (const { recording, audio } of song.recordings) {
          const pick = picks.get(key(i, recording));
          const local = !audio && !pick ? here(recording) : undefined;
          const bytes = local && (await library.audioOf(local.id));
          if (pick) mine.set(recording.id, pick);
          // Read before anything is written: with "replace", that recording is the one replaced.
          else if (local && bytes) {
            mine.set(recording.id, { bytes, name: local.name, type: local.mimeType });
          }
        }
        const result = await restoreSong(song, {
          keepIds: !duplicate || choice === 'replace',
          picked: mine,
          deps: library.audioDeps,
          groups,
        });
        if (!result) continue;
        if (duplicate && choice === 'replace') replace.add(result.project.id);
        leftOut.push(...result.leftOut.map((name) => `“${name}” (${result.project.title})`));
        restored.push(result);
      }
      await library.restore(restored, replace);
      const titles = restored.map((r) => `“${r.project.title}”`);
      const what = titles.length > 3 ? `${titles.length} songs` : titles.join(', ');
      ondone(
        `Imported ${what}.` +
          (leftOut.length
            ? ` Without their audio, these recordings were left out: ${leftOut.join(', ')}. Import the file again with your copy to add them.`
            : ''),
      );
    } catch (e) {
      error = `The import failed: ${(e as Error).message}`;
    } finally {
      busy = false;
    }
  }

  const MATCH_TEXT: Record<AudioMatch, string> = {
    exact: 'The same recording: the sync fits.',
    close: 'Probably the same recording in another format. Check that bar 1 is in place in Setup.',
    different: 'This seems to be a different recording: the sync may not fit.',
  };
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="song-import-title"
  oncancel={(e) => {
    if (busy) e.preventDefault();
    else oncancel();
  }}
>
  <h2 id="song-import-title">
    {file.kind === 'library' ? 'Restore from' : 'Import'}
    {source}
  </h2>
  <p class="summary">
    {plural(importable, 'song')} to import{#if importable < songs.length}, {songs.length -
        importable} that can't be read{/if}.
  </p>

  {#if wanted.length}
    <div class="pick-many">
      <p>
        {wanted.length === 1
          ? 'One recording’s audio is not in this file.'
          : `${wanted.length} recordings’ audio is not in this file.`}
        Pick your audio files, all at once: each one finds its song.
      </p>
      <button onclick={() => manyInput.click()} disabled={busy || matching}>
        {matching ? 'Reading the files…' : 'Pick audio files…'}
      </button>
      {#if matched}
        <p class="muted" role="status" data-testid="audio-matched">{matched}</p>
      {/if}
    </div>
  {/if}

  {#if duplicates}
    <fieldset class="choice">
      <legend>
        {duplicates === 1
          ? 'One song is already in your library.'
          : `${duplicates} songs are already in your library.`}
      </legend>
      <label>
        <input type="radio" name="duplicates" value="both" bind:group={choice} />
        Keep both
      </label>
      <label>
        <input type="radio" name="duplicates" value="replace" bind:group={choice} />
        Replace {duplicates === 1 ? 'it' : 'them'} with the one{duplicates === 1 ? '' : 's'} in this file
      </label>
    </fieldset>
  {/if}

  <ul class="items">
    {#each songs as song, i (i)}
      {@const problems = [...song.check.problems, ...song.problems]}
      <li class:skipped={!song.check.record}>
        <h3>
          {song.info.title ?? song.title}
          {#if !song.check.record}
            <span class="tag">can't be read</span>
          {:else if isDuplicate(i)}
            <span class="tag">already in your library</span>
          {/if}
        </h3>
        {#if problems.length}
          <ul class="problems">
            {#each problems as problem, j (j)}
              <li class={problem.severity}>
                <span class="severity">{problem.severity}</span>
                <span class="where">{problem.where}</span>
                <span class="message">{problem.message}</span>
              </li>
            {/each}
          </ul>
        {/if}
        {#each song.recordings as { recording, sync, audio } (recording.id)}
          {@const pick = picks.get(key(i, recording))}
          <div class="recording" data-testid="import-recording">
            <span>
              Recording “{recording.name}”, {formatDuration(recording.durationSec)}{#if sync}, with
                its sync{/if}.
            </span>
            {#if audio}
              <span class="muted">Its audio is in the file.</span>
            {:else if here(recording) && !pick}
              <span class="muted" data-testid="audio-on-device">
                Its audio is already on this device (“{here(recording)!.name}”).
              </span>
            {:else}
              <span class="muted">
                Its audio is not in the file: pick your copy, or the song comes without it.
              </span>
              <button onclick={() => pickFor(i, recording)} disabled={busy}>
                {pick ? 'Pick another…' : 'Pick your copy…'}
              </button>
              {#if pick}
                <span class="match {pick.match}" data-testid="audio-match">
                  “{pick.name}”, {formatDuration(pick.durationSec)}: {MATCH_TEXT[pick.match]}
                </span>
              {/if}
            {/if}
          </div>
        {/each}
      </li>
    {/each}
  </ul>

  {#if pickError}
    <p class="error" role="alert">{pickError}</p>
  {/if}
  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}

  <input
    bind:this={manyInput}
    type="file"
    accept={AUDIO_ACCEPT}
    multiple
    hidden
    data-testid="import-audio-files"
    onchange={(e) => {
      const input = e.currentTarget;
      const chosen = [...(input.files ?? [])];
      if (chosen.length) void pickedMany(chosen).finally(() => (input.value = ''));
    }}
  />
  <input
    bind:this={audioInput}
    type="file"
    accept={AUDIO_ACCEPT}
    hidden
    data-testid="import-audio-file"
    onchange={(e) => {
      const input = e.currentTarget;
      const [chosen] = input.files ?? [];
      if (chosen) void picked(chosen).finally(() => (input.value = ''));
    }}
  />

  <div class="actions">
    <button onclick={oncancel} disabled={busy}>Cancel</button>
    <button class="primary" onclick={confirm} disabled={busy || importable === 0}>
      {busy
        ? 'Importing…'
        : importable === 0
          ? 'Nothing to import'
          : `Import ${plural(importable, 'song')}`}
    </button>
  </div>
</dialog>

<style>
  dialog {
    width: min(760px, 92vw);
    max-height: 86vh;
    background: var(--card);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 1.5rem;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.6);
  }
  h2 {
    margin: 0 0 0.5rem;
  }
  .summary,
  .muted {
    color: var(--muted);
  }
  .summary {
    margin: 0 0 1rem;
  }
  .pick-many {
    display: grid;
    gap: 0.4rem;
    justify-items: start;
    margin: 0 0 1rem;
  }
  .pick-many p {
    margin: 0;
  }
  .choice {
    display: grid;
    gap: 0.25rem;
    margin: 0 0 1rem;
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .items {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .items > li {
    border-top: 1px solid var(--line);
    padding: 0.75rem 0;
  }
  .skipped h3 {
    color: var(--muted);
    text-decoration: line-through;
  }
  h3 {
    margin: 0 0 0.25rem;
    font-size: 1rem;
  }
  .tag {
    font-size: 0.75rem;
    font-weight: normal;
    color: var(--muted);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 0 0.4rem;
    margin-left: 0.4rem;
  }
  .problems {
    list-style: none;
    padding: 0;
    margin: 0;
    font-size: 0.9rem;
  }
  .problems li {
    display: grid;
    grid-template-columns: 5.5rem 11rem 1fr;
    gap: 0.5rem;
    padding: 0.2rem 0;
  }
  .severity {
    text-transform: uppercase;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .error .severity {
    color: #ff6b6b;
  }
  .warning .severity {
    color: #f5c451;
  }
  .where {
    color: var(--muted);
  }
  .recording {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    margin-top: 0.4rem;
    font-size: 0.95rem;
  }
  .match {
    flex-basis: 100%;
  }
  .match.exact {
    color: #6fcf97;
  }
  .match.close,
  .match.different {
    color: #f5c451;
  }
  p.error {
    color: #ff6b6b;
    margin: 1rem 0 0;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 1rem;
  }
</style>
