<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  // Phase 0 shell. Song import and the library arrive in Phase 1 (PLAN.md §7).
</script>

<header>
  <p class="brand">Groove Mate</p>
  <h1>My Songs</h1>
  <button class="primary" disabled title="Song import arrives in Phase 1">+ Import Song</button>
</header>

<section class="empty" aria-label="Song library">
  <p>No songs yet.</p>
  <p class="muted">Import a Song JSON from Groove Studio or your teacher to get started.</p>
</section>

<footer class="muted">Your music. Your score. Your tempo. · Local library</footer>

<style>
  header {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    gap: 0.25rem 1rem;
    margin-bottom: 2rem;
  }

  .brand {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--accent);
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  h1 {
    margin: 0;
    font-size: 2rem;
  }

  .empty {
    background: var(--card);
    border: 1px dashed var(--line);
    border-radius: 12px;
    padding: 3rem 1.5rem;
    text-align: center;
  }

  .empty p {
    margin: 0.25rem 0;
  }

  .muted {
    color: var(--muted);
  }

  footer {
    margin-top: 2rem;
    font-size: 0.875rem;
  }
</style>
