<!--
  M3 switch: a 52 × 32 track whose handle grows and shows a check when on.
  Named by `label`, or by the element `labelledby` points at.
-->
<script lang="ts">
  import Icon from './Icon.svelte';

  interface Props {
    checked: boolean;
    onchange: (checked: boolean) => void;
    label?: string;
    labelledby?: string;
    describedby?: string;
    disabled?: boolean;
  }

  let { checked, onchange, label, labelledby, describedby, disabled = false }: Props = $props();
</script>

<button
  type="button"
  class="sw"
  class:on={checked}
  role="switch"
  aria-checked={checked}
  aria-label={label}
  aria-labelledby={labelledby}
  aria-describedby={describedby}
  {disabled}
  onclick={() => onchange(!checked)}
>
  <span class="sw-handle">{#if checked}<Icon name="check" size={16} />{/if}</span>
</button>

<style>
  .sw {
    position: relative;
    flex: none;
    width: 52px;
    height: 32px;
    padding: 0;
    border: 2px solid var(--md-sys-color-outline-strong);
    border-radius: var(--shape-full);
    background: var(--md-sys-color-surface-highest);
    transition:
      background-color var(--dur-short4) linear,
      border-color var(--dur-short4) linear;
  }

  .sw.on {
    border-color: var(--md-sys-color-primary);
    background: var(--md-sys-color-primary);
  }

  .sw-handle {
    position: absolute;
    top: 50%;
    left: 6px;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--md-sys-color-outline-strong);
    color: var(--md-sys-color-primary);
    transform: translateY(-50%);
    transition:
      left var(--dur-short4) var(--ease-emphasized),
      width var(--dur-short4) var(--ease-emphasized),
      height var(--dur-short4) var(--ease-emphasized),
      background-color var(--dur-short4) linear;
  }

  .sw.on .sw-handle {
    left: 22px;
    width: 24px;
    height: 24px;
    background: var(--md-sys-color-on-primary);
  }

  /* The state layer: a halo round the handle */
  .sw-handle::before {
    content: '';
    position: absolute;
    inset: -8px;
    border-radius: 50%;
    background: var(--md-sys-color-on-surface);
    opacity: 0;
    transition: opacity var(--dur-short4) linear;
  }

  .sw.on .sw-handle::before {
    inset: -4px;
    background: var(--md-sys-color-primary);
  }

  .sw:hover .sw-handle::before {
    opacity: 0.08;
  }

  .sw:focus-visible .sw-handle::before,
  .sw:active .sw-handle::before {
    opacity: 0.1;
  }

  .sw:disabled {
    opacity: 0.38;
    cursor: default;
  }

  .sw :global(.i) {
    position: relative;
  }

  :global(:root[data-motion='reduced']) .sw,
  :global(:root[data-motion='reduced']) .sw-handle {
    transition: none;
  }
</style>
