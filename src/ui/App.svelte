<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import { library } from './library.svelte';
  import Library from './library/Library.svelte';
  import ScoreView from './practice/ScoreView.svelte';
  import SetupView from './setup/SetupView.svelte';
  import { router } from './router.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
</script>

<UpdateBanner />
{#if library.notice}
  <p class="notice" role="alert">
    {library.notice}
    <button onclick={() => location.reload()}>Reload</button>
  </p>
{/if}
{#if router.route.name === 'song'}
  <ScoreView id={router.route.id} />
{:else if router.route.name === 'setup'}
  <SetupView id={router.route.id} />
{:else}
  <main>
    <Library />
  </main>
{/if}

<style>
  .notice {
    display: flex;
    gap: 1rem;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 0.5rem 1rem;
    background: #5a4410;
  }
  main {
    max-width: 1100px;
    margin: 0 auto;
    padding: 2rem 1.5rem;
  }
</style>
