<!--
  A Fluent 2 shared colour, picked from all 49 in a popover grid (7 × 7). Each
  swatch is the colour's marker (`--tn`, theme/swatches.ts), so it looks as it
  will on a notebook or section, in light or dark mode. The grid is a radio group: the arrow keys,
  Home and End move, Enter or Space or a click picks and closes, Escape and
  Tab close it. The trigger shows the colour and its name (`compact`: the
  swatch alone, for a select option's row). With `anchor` there is no
  trigger: the grid opens at once from that element (a menu's "Colour") and
  `onclose` hears it close.
-->
<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { FLUENT_COLOR_KEYS, type FluentColorKey } from '@daedalus/shared';
  import { colourName } from '../theme/fluent.ts';
  import Icon from './Icon.svelte';
  import Popover from './Popover.svelte';
  import { gridMove } from './grid.ts';

  interface Props {
    /** The colour picked, or null when none of the 49 is (a custom theme's typed key). */
    value: FluentColorKey | null;
    onchange: (key: FluentColorKey) => void;
    /** What the colour is for, such as "Colour" or "Colour of Quick notes". */
    label?: string;
    compact?: boolean;
    /** Open from this element, with no trigger of its own. */
    anchor?: HTMLElement | null;
    onclose?: () => void;
  }

  let { value, onchange, label = 'Colour', compact = false, anchor = null, onclose }: Props = $props();

  const COLS = 7;
  let trigger = $state<HTMLButtonElement>();
  let grid = $state<HTMLDivElement>();
  let open = $state(false);
  let focusIndex = $state(0);
  const shown = $derived(FLUENT_COLOR_KEYS[focusIndex] ?? value ?? FLUENT_COLOR_KEYS[0]);
  const name = $derived(value ? colourName(value) : 'None picked');

  const cells = () => Array.from(grid?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);

  async function show() {
    focusIndex = value ? Math.max(0, FLUENT_COLOR_KEYS.indexOf(value)) : 0;
    open = true;
    await tick();
    cells()[focusIndex]?.focus({ preventScroll: true });
  }

  // An anchored grid keeps the element it opened from while it closes (its owner may let go of it first)
  const fixedAnchor = untrack(() => anchor);
  const from = $derived(fixedAnchor ?? trigger);

  onMount(() => {
    if (fixedAnchor) void show();
  });

  function closed() {
    open = false;
    onclose?.();
  }

  function close() {
    closed();
    (fixedAnchor ?? trigger)?.focus({ preventScroll: true });
  }

  function pick(key: FluentColorKey) {
    // Told before it closes: an anchored grid's owner lets go of what it was for on close
    if (key !== value) onchange(key);
    close();
  }

  function onkeydown(e: KeyboardEvent, i: number) {
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    const next = gridMove(e.key, i, FLUENT_COLOR_KEYS.length, COLS);
    if (next === null) return;
    e.preventDefault();
    focusIndex = next;
    cells()[next]?.focus({ preventScroll: true });
  }
</script>

{#if !fixedAnchor}
<button
  bind:this={trigger}
  type="button"
  class="sp-trigger sl"
  class:compact
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-label="{label}: {name}"
  title={compact ? name : undefined}
  onclick={() => (open ? close() : void show())}
>
  <span class="sp-disc" class:none={!value} data-tone={value ?? undefined}></span>
  {#if !compact}
    <span class="sp-name">{name}</span>
    <Icon name="keyboard_arrow_down" size={20} />
  {/if}
</button>
{/if}

{#if open && from}
  <Popover anchor={from} {label} width={COLS * 32 + (COLS - 1) * 8 + 28} autofocus={false} onclose={closed}>
    <div class="sp-grid" role="radiogroup" aria-label={label} bind:this={grid}>
      {#each FLUENT_COLOR_KEYS as key, i (key)}
        {@const on = key === value}
        <button
          type="button"
          class="sp-cell"
          data-tone={key}
          role="radio"
          aria-checked={on}
          aria-label={colourName(key)}
          title={colourName(key)}
          tabindex={i === focusIndex ? 0 : -1}
          onclick={() => pick(key)}
          onkeydown={(e) => onkeydown(e, i)}
          onfocus={() => (focusIndex = i)}
          onpointerenter={() => (focusIndex = i)}
        >
          {#if on}<Icon name="check" size={18} />{/if}
        </button>
      {/each}
    </div>
    <p class="sp-caption" aria-hidden="true"><span class="sp-dot" data-tone={shown}></span>{colourName(shown)}</p>
  </Popover>
{/if}

<style>
  .sp-trigger {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    height: 40px;
    padding: 0 10px 0 6px;
    border: 1px solid var(--md-sys-color-outline-strong);
    border-radius: var(--shape-full);
    background-color: transparent;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  .sp-trigger.compact {
    width: 40px;
    padding: 0;
    justify-content: center;
    border: 0;
  }

  .sp-disc {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--tn);
  }

  .sp-disc.none {
    background: transparent;
    box-shadow: inset 0 0 0 2px var(--md-sys-color-outline);
  }

  .sp-name {
    min-width: 0;
  }

  .sp-grid {
    display: grid;
    grid-template-columns: repeat(7, 32px);
    gap: 8px;
  }

  .sp-cell {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--tn);
    color: var(--tn-on);
    transition: transform var(--dur-short4) var(--ease-standard);
  }

  .sp-cell:hover {
    transform: scale(1.08);
  }

  .sp-cell[aria-checked='true'] {
    box-shadow:
      0 0 0 2px var(--menu-bg),
      0 0 0 4px var(--md-sys-color-primary);
  }

  .sp-caption {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font: 500 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .sp-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--tn);
  }

  :global(:root[data-motion='reduced']) .sp-cell {
    transition: none;
  }
</style>
