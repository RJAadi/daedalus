<!--
  M3 segmented button for one choice out of a few: a pill of outlined
  segments, the chosen one filled (secondary container) with a check. A radio
  group for assistive tech: the arrow keys move the choice, Tab leaves it.

  A click hands the choice on (`onchange`) at once. The arrow keys move it on
  screen at once but hand it on only where they stop: after a short pause
  (SETTLE_MS) or when focus leaves the group, so walking across the options
  saves once. A disabled option can't be chosen and the arrows go past it.
-->
<script lang="ts" module>
  /** How long the arrow keys rest on an option before it counts as chosen. */
  export const SETTLE_MS = 400;
</script>

<script lang="ts" generics="V extends string | number | boolean | null">
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';

  interface Props {
    /** Each option, with an icon shown while it isn't chosen (the chosen one shows a check). */
    options: { value: V; label: string; disabled?: boolean; icon?: string }[];
    value: V;
    onchange: (value: V) => void;
    /** The group's accessible name. */
    label: string;
  }

  let { options, value, onchange, label }: Props = $props();

  let group: HTMLDivElement;
  /** Where the arrow keys have moved the choice to, not handed on yet. */
  let moving = $state<{ value: V } | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  const shown = $derived(moving ? moving.value : value);
  const current = $derived(Math.max(0, options.findIndex((o) => o.value === shown)));

  function choose(next: V) {
    if (timer) clearTimeout(timer);
    timer = null;
    moving = null;
    if (next !== value) onchange(next);
  }

  /** Hand on where the arrow keys stopped. */
  function settle() {
    if (moving) choose(moving.value);
  }

  function onkeydown(e: KeyboardEvent, i: number) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    let next = i;
    for (let n = 0; n < options.length; n++) {
      next = (next + step + options.length) % options.length;
      if (!options[next].disabled) break;
    }
    if (next === i) return;
    moving = { value: options[next].value };
    if (timer) clearTimeout(timer);
    timer = setTimeout(settle, SETTLE_MS);
    group.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  }

  function onfocusout(e: FocusEvent) {
    if (!group.contains(e.relatedTarget as Node | null)) settle();
  }

  // Closed while the arrows were resting somewhere: that still counts
  onDestroy(settle);
</script>

<div class="seg" role="radiogroup" aria-label={label} bind:this={group} {onfocusout}>
  {#each options as option, i (option.label)}
    {@const on = option.value === shown}
    <button
      type="button"
      class="seg-b sl"
      class:on
      role="radio"
      aria-checked={on}
      disabled={option.disabled}
      tabindex={i === current ? 0 : -1}
      onclick={() => !option.disabled && choose(option.value)}
      onkeydown={(e) => onkeydown(e, i)}
    >
      {#if on}<Icon name="check" size={18} />{:else if option.icon}<Icon name={option.icon} size={18} />{/if}
      <span>{option.label}</span>
    </button>
  {/each}
</div>

<style>
  .seg {
    display: inline-flex;
    max-width: 100%;
    height: 40px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: var(--shape-full);
    overflow: hidden;
  }

  .seg-b {
    display: inline-flex;
    flex: 1 1 auto;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-width: 104px;
    padding: 0 16px;
    border: 0;
    border-left: 1px solid var(--md-sys-color-outline);
    background-color: transparent;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    overflow: visible;
  }

  .seg-b:first-child {
    border-left: 0;
  }

  .seg-b span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .seg-b.on {
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .seg-b:focus-visible {
    outline-offset: -3px;
  }

  .seg-b:disabled {
    color: color-mix(in srgb, var(--md-sys-color-on-surface) 38%, transparent);
    cursor: default;
    --sl-c: transparent;
  }
</style>
