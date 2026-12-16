<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  // Saving files: one song (a `.groovemate` file, or Song JSON for Groove Studio), or the
  // whole library (a backup, how much space it takes, and Groove Studio). DATA_FORMAT §2, §6.
  import type { Project } from '../../core/storage/project';
  import { library } from '../library.svelte';
  import { formatBytes } from '../practice/format';
  import { download } from './exportPdf';

  interface Props {
    /** The song to export; null for the whole library. */
    project: Project | null;
    /** Pick a backup file to restore (the library's import). */
    onrestore: () => void;
    onclose: (message: string | null) => void;
  }
  let { project, onrestore, onclose }: Props = $props();

  let dialog: HTMLDialogElement;
  $effect(() => {
    dialog.showModal();
  });

  /** The song's recordings (to offer their audio), or the library's storage. */
  let recordings = $state<number | null>(null);
  let storage = $state<Awaited<ReturnType<typeof library.storage>> | null>(null);
  $effect(() => {
    if (project) {
      void library
        .recordings()
        .then((store) => store.listByProject(project.id))
        .then((list) => (recordings = list.length));
    } else void library.storage().then((s) => (storage = s));
  });

  // The audio is left out unless asked for (DATA_FORMAT §6): the MP3s are on the computer
  // already, and a file with them is as large as all of them together.
  let includeAudio = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function save(make: () => Promise<File>) {
    busy = true;
    error = null;
    try {
      const file = await make();
      download(file);
      onclose(`Saved ${file.name}.`);
    } catch (e) {
      error = `The file could not be made: ${(e as Error).message}`;
    } finally {
      busy = false;
    }
  }

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="export-title"
  oncancel={(e) => {
    if (busy) e.preventDefault();
    else onclose(null);
  }}
>
  {#if project}
    <h2 id="export-title">Export “{project.title}”</h2>
    <section>
      <h3>Song file (.groovemate)</h3>
      <p class="muted">
        The score, its sync, loops and settings: open it in Groove Mate on another computer, or give
        it to a student.
      </p>
      {#if recordings}
        <label>
          <input type="checkbox" bind:checked={includeAudio} />
          Include the recording's audio
        </label>
        <p class="muted small">
          Left out, the file stays small, and whoever opens it picks their own copy of the song.
        </p>
      {/if}
      <button
        class="primary"
        disabled={busy}
        onclick={() => save(() => library.exportSong(project, includeAudio))}
      >
        Save song file
      </button>
    </section>
    <section>
      <h3>For Groove Studio</h3>
      <p class="muted">The score as a Song JSON file, which Groove Studio can import.</p>
      <button disabled={busy} onclick={() => save(() => library.exportGrooveStudio([project]))}>
        Save Song JSON
      </button>
    </section>
  {:else}
    <h2 id="export-title">Back up your songs</h2>
    <p class="storage" data-testid="storage">
      {#if storage}
        On this device: {plural(storage.songs, 'song')}, {plural(storage.recordings, 'recording')}
        ({formatBytes(storage.audioBytes)} of audio).
        {#if storage.quota}
          The browser lets Groove Mate keep up to {formatBytes(storage.quota)}.
        {/if}
      {:else}
        …
      {/if}
    </p>
    <section>
      <h3>Back up all songs</h3>
      <p class="muted">
        One small file with every song, its sync, loops and settings. Keep it somewhere safe, such
        as iCloud Drive or Google Drive.
      </p>
      <label>
        <input type="checkbox" bind:checked={includeAudio} />
        Include the recordings' audio
      </label>
      <p class="muted small">
        Left out, restoring asks for your MP3s: pick them all at once, and each finds its song.
      </p>
      <button
        class="primary"
        disabled={busy}
        onclick={() => save(() => library.exportLibrary(includeAudio))}
      >
        Save backup
      </button>
    </section>
    <section>
      <h3>Restore</h3>
      <p class="muted">Add the songs from a backup file to this library.</p>
      <button
        disabled={busy}
        onclick={() => {
          onclose(null);
          onrestore();
        }}
      >
        Restore from a backup…
      </button>
    </section>
    <section>
      <h3>For Groove Studio</h3>
      <p class="muted">Every score in one Groove Studio backup file.</p>
      <button disabled={busy} onclick={() => save(() => library.exportGrooveStudio())}>
        Save Groove Studio backup
      </button>
    </section>
  {/if}

  {#if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  <div class="actions">
    <button onclick={() => onclose(null)} disabled={busy}>Close</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(560px, 92vw);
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
    margin: 0 0 0.75rem;
  }
  h3 {
    margin: 0 0 0.25rem;
    font-size: 1rem;
  }
  section {
    border-top: 1px solid var(--line);
    padding: 0.75rem 0;
    display: grid;
    gap: 0.4rem;
    justify-items: start;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 0.875rem;
  }
  .storage {
    margin-bottom: 0.75rem;
  }
  p.error {
    color: #ff6b6b;
    margin-top: 0.75rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 0.5rem;
  }
</style>
