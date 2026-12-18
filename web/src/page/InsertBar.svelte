<!--
  The insert toolbar in the sheet bar: Code block, Diagram and Image. Each
  puts its kind into the box being typed in, at the caret, or into a new box
  in the middle of the view (page/PageView.svelte decides which). A button
  shows once its kind can be inserted (`INSERTABLE`); with none, the bar
  isn't shown.

  A press on the bar keeps focus (and the caret) in the box it inserts into.
-->
<script lang="ts" module>
  export type InsertKind = 'code' | 'diagram' | 'image';

  /** The kinds that can be inserted so far. */
  export const INSERTABLE: Record<InsertKind, boolean> = { code: false, diagram: false, image: false };
</script>

<script lang="ts">
  import Icon from '../ui/Icon.svelte';

  interface Props {
    oninsert: (kind: InsertKind) => void;
    /** Which kinds show (the ones that work, by default). */
    kinds?: Record<InsertKind, boolean>;
  }

  let { oninsert, kinds = INSERTABLE }: Props = $props();

  const BUTTONS: { kind: InsertKind; label: string; icon: string; hint: string }[] = [
    { kind: 'code', label: 'Code block', icon: 'code_blocks', hint: 'type ``` and Enter' },
    { kind: 'diagram', label: 'Diagram', icon: 'schema', hint: 'opens draw.io' },
    { kind: 'image', label: 'Image', icon: 'image', hint: 'or paste one' },
  ];

  const shown = $derived(BUTTONS.filter((b) => kinds[b.kind]));
</script>

{#if shown.length}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="insert" role="toolbar" aria-label="Insert" tabindex="-1" onmousedown={(e) => e.preventDefault()}>
    {#each shown as b (b.kind)}
      <button type="button" class="ins-btn sl" data-tip={b.label} data-tip-hint={b.hint} onclick={() => oninsert(b.kind)}>
        <Icon name={b.icon} size={18} />
        <span>{b.label}</span>
      </button>
    {/each}
  </div>
{/if}

<style>
  .insert {
    display: flex;
    gap: 2px;
    padding: 4px;
    border-radius: var(--shape-full);
    background: var(--md-sys-color-surface-container);
  }

  .ins-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 14px 0 10px;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    font: 500 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }
</style>
