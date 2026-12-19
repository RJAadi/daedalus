<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';

  interface Props {
    /** The icon; `children` replace it when given (an icon with a badge, say). */
    icon?: string;
    ariaLabel: string;
    onclick?: (e: MouseEvent) => void;
    /** 'sm' is the 40 px button used in column heads, bars and rows. */
    size?: 'md' | 'sm';
    iconSize?: number;
    ariaHaspopup?: 'menu' | 'dialog';
    ariaExpanded?: boolean;
    title?: string;
    /** The tooltip (ui/Tooltip.svelte), and a shortcut or note after it. */
    tip?: string;
    tipHint?: string;
    /** The shortcut, for assistive technology (`aria-keyshortcuts`). */
    keyshortcuts?: string;
    disabled?: boolean;
    el?: HTMLButtonElement;
    children?: Snippet;
  }

  let {
    icon,
    ariaLabel,
    onclick,
    size = 'md',
    iconSize = 24,
    ariaHaspopup,
    ariaExpanded,
    title,
    tip,
    tipHint,
    keyshortcuts,
    disabled = false,
    el = $bindable(),
    children,
  }: Props = $props();
</script>

<button
  bind:this={el}
  type="button"
  class="icon-btn"
  class:sm={size === 'sm'}
  aria-label={ariaLabel}
  aria-haspopup={ariaHaspopup}
  aria-expanded={ariaExpanded}
  aria-keyshortcuts={keyshortcuts}
  data-tip={tip}
  data-tip-hint={tipHint}
  {title}
  {disabled}
  {onclick}
>
  {#if children}{@render children()}{:else if icon}<Icon name={icon} size={iconSize} />{/if}
</button>

<style>
  .icon-btn {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--md-sys-color-on-surface-variant);
    position: relative;
    border-radius: 50%;
    flex: none;
  }

  .icon-btn.sm {
    width: 40px;
    height: 40px;
  }

  .icon-btn::before {
    content: '';
    position: absolute;
    inset: 4px;
    border-radius: 50%;
    background: var(--md-sys-color-on-surface);
    opacity: 0;
    /* The reference .icon-btn's state layer: 100 ms */
    transition: opacity var(--dur-short2) linear;
  }

  .icon-btn.sm::before {
    inset: 2px;
  }

  .icon-btn :global(.i) {
    position: relative;
  }

  .icon-btn:hover::before {
    opacity: 0.08;
  }

  .icon-btn:disabled {
    color: color-mix(in srgb, var(--md-sys-color-on-surface) 38%, transparent);
    cursor: default;
  }

  .icon-btn:disabled::before {
    opacity: 0;
  }

  .icon-btn:active::before,
  .icon-btn:focus-visible::before,
  .icon-btn[aria-expanded='true']::before {
    opacity: 0.1;
  }
</style>
