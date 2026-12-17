<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  // A song's practice history (PLAN Phase 6): totals, then each session, the latest first.
  import type { Project } from '../../core/storage/project';
  import { summarize, type PracticeSession } from '../../core/storage/sessions';
  import { library } from '../library.svelte';
  import { practiceTime, speedRange } from './format';

  interface Props {
    project: Project;
    onclose: () => void;
  }
  let { project, onclose }: Props = $props();

  let dialog: HTMLDialogElement;
  $effect(() => {
    dialog.showModal();
  });

  let sessions = $state.raw<PracticeSession[] | null>(null);
  let error = $state<string | null>(null);
  $effect(() => {
    library.sessionsOf(project.id).then(
      (list) => (sessions = list),
      (e: unknown) => (error = `The history could not be read: ${(e as Error).message}`),
    );
  });
  const summary = $derived(sessions && summarize(sessions));
  const times = (n: number) => (n === 1 ? '1 session' : `${n} sessions`);
  const when = (at: number) =>
    new Date(at).toLocaleString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
</script>

<dialog bind:this={dialog} aria-labelledby="history-title" oncancel={() => onclose()}>
  <h2 id="history-title">Practice history: {project.title}</h2>
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else if !sessions || !summary}
    <p class="muted">…</p>
  {:else if sessions.length === 0}
    <p class="muted">Not practised yet. Each visit you play it for 10 s or more is kept here.</p>
  {:else}
    <p data-testid="history-totals">
      Last 7 days: {times(summary.weekSessions)}, {practiceTime(summary.weekSec)}. In all: {times(
        summary.sessions,
      )}, {practiceTime(summary.totalSec)}.
    </p>
    <table>
      <thead>
        <tr><th>When</th><th>Played</th><th>Speed</th><th>With</th></tr>
      </thead>
      <tbody>
        {#each sessions as s (s.id)}
          <tr>
            <td>{when(s.startedAt)}</td>
            <td>{practiceTime(s.playedSec)}</td>
            <td>{speedRange(s.slowestRate, s.fastestRate)}</td>
            <td>{s.withRecording ? 'Recording' : 'Drums'}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  <div class="actions">
    <button class="primary" onclick={() => onclose()}>Close</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(640px, 92vw);
    max-height: 85vh;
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
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 0.75rem;
    font-size: 0.9rem;
  }
  th {
    text-align: left;
    color: var(--muted);
    font-weight: 500;
  }
  th,
  td {
    padding: 0.3rem 0.5rem 0.3rem 0;
    border-bottom: 1px solid var(--line);
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #ff6b6b;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 1rem;
  }
</style>
