<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts">
  import Library from './library/Library.svelte';
  import ScoreView from './practice/ScoreView.svelte';
  import { router } from './router.svelte';
  import UpdateBanner from './UpdateBanner.svelte';
</script>

<UpdateBanner />
{#if router.route.name === 'song'}
  <ScoreView id={router.route.id} />
{:else}
  <main>
    <Library />
  </main>
{/if}

<style>
  main {
    max-width: 1100px;
    margin: 0 auto;
    padding: 2rem 1.5rem;
  }
</style>
