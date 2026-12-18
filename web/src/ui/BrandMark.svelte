<!--
  The Daedalus mark, from `brand.ts`: a rounded square in primary holding
  three blocks in on-primary. Decorative: the app name sits beside it.
-->
<script lang="ts">
  import { MARK } from './brand.ts';

  let { size = 32, class: cls = '' }: { size?: number; class?: string } = $props();
</script>

<svg class="brand-mark-svg {cls}" width={size} height={size} viewBox="0 0 {MARK.size} {MARK.size}" aria-hidden="true">
  <rect width={MARK.size} height={MARK.size} rx={MARK.radius} fill="var(--md-sys-color-primary)" />
  {#each MARK.blocks as block, i (i)}
    <rect x={block.x} y={block.y} width={block.w} height={block.h} rx={block.r} fill="var(--md-sys-color-on-primary)" opacity={block.opacity} />
  {/each}
</svg>

<style>
  .brand-mark-svg {
    display: block;
    flex: none;
  }
</style>
