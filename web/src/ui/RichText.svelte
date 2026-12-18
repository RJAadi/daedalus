<!-- Text with its bold runs (see lib/rich.ts). -->
<script lang="ts">
  import { richParts, type Rich } from '../lib/rich.ts';

  let { text }: { text: Rich } = $props();
</script>

{#each richParts(text) as part, i (i)}{#if typeof part === 'string'}{part}{:else}<b>{part.strong}</b>{/if}{/each}
