<!--
  M3 filter chip: 32 px, an 8 px corner, outlined until it is selected, then
  filled in secondary container with a leading check. Used as a radio in a
  group (search's All notebooks / This notebook / This section) or on its own
  as a toggle (`role="checkbox"`).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  interface Props {
    selected: boolean;
    role?: 'radio' | 'checkbox';
    /** A leading icon shown while it isn't selected (the check takes its place). */
    icon?: string;
    disabled?: boolean;
    /** Roving focus in a radio group: only the selected chip is a Tab stop. */
    tabindex?: number;
    onclick?: (e: MouseEvent) => void;
    onkeydown?: (e: KeyboardEvent) => void;
    el?: HTMLButtonElement;
    children: Snippet;
  }

  let { selected, role = 'checkbox', icon, disabled = false, tabindex, onclick, onkeydown, el = $bindable(), children }: Props = $props();
</script>

<button
  bind:this={el}
  type="button"
  class="chip sl"
  class:has-lead={selected || !!icon}
  {role}
  aria-checked={selected}
  {disabled}
  {tabindex}
  {onclick}
  {onkeydown}
>
  {#if selected}<Icon name="check" size={18} />{:else if icon}<Icon name={icon} size={18} />{/if}
  {@render children()}
</button>

<style>
  .chip {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 8px;
    height: 32px;
    padding: 0 16px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: var(--shape-sm);
    background-color: transparent;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
  }

  .chip.has-lead {
    padding-left: 8px;
  }

  .chip[aria-checked='true'] {
    border-color: transparent;
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .chip:disabled {
    opacity: 0.38;
    cursor: default;
    --sl: 0%;
  }
</style>
