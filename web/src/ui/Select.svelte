<!--
  A choice from a list, as an M3 outlined field over the browser's own select
  (so keys, type-ahead and screen readers work as everywhere). Its label always
  sits on the outline. `--tf-bg` is the surface behind the label.
-->
<script lang="ts" generics="V extends string">
  import Icon from './Icon.svelte';

  interface Props {
    label: string;
    value: V;
    options: { value: V; label: string; disabled?: boolean }[];
    onchange: (value: V) => void;
    supporting?: string;
    error?: string | null;
  }

  let { label, value, options, onchange, supporting, error = null }: Props = $props();

  const uid = $props.id();
  const note = $derived(error ?? supporting ?? null);
</script>

<div class="sel" class:has-error={!!error}>
  <select
    id="sel-{uid}"
    {value}
    aria-describedby={note ? `sel-note-${uid}` : undefined}
    aria-invalid={error ? 'true' : undefined}
    onchange={(e) => onchange((e.currentTarget as HTMLSelectElement).value as V)}
  >
    {#each options as option (option.value)}
      <option value={option.value} disabled={option.disabled}>{option.label}</option>
    {/each}
  </select>
  <label for="sel-{uid}">{label}</label>
  <span class="sel-chev"><Icon name="keyboard_arrow_down" size={24} /></span>
  {#if note}<span class="sel-note" id="sel-note-{uid}" class:err={!!error}>{note}</span>{/if}
</div>

<style>
  .sel {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  select {
    width: 100%;
    height: 56px;
    padding: 0 44px 0 16px;
    border: 1px solid var(--md-sys-color-outline-strong);
    border-radius: var(--shape-xs);
    background: transparent;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    outline: 0;
    appearance: none;
    cursor: pointer;
  }

  select:hover {
    border-color: var(--md-sys-color-on-surface);
  }

  select:focus-visible {
    border-color: var(--md-sys-color-primary);
    box-shadow: inset 0 0 0 1px var(--md-sys-color-primary);
  }

  option {
    background: var(--menu-bg);
    color: var(--md-sys-color-on-surface);
  }

  label {
    position: absolute;
    top: -8px;
    left: 12px;
    max-width: calc(100% - 24px);
    padding: 0 4px;
    overflow: hidden;
    background: var(--tf-bg, var(--sheet));
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
    text-overflow: ellipsis;
    pointer-events: none;
  }

  .sel:focus-within label {
    color: var(--md-sys-color-primary);
  }

  .sel-chev {
    position: absolute;
    top: 16px;
    right: 12px;
    color: var(--md-sys-color-on-surface-variant);
    pointer-events: none;
  }

  .has-error select {
    border-color: var(--danger-text);
  }

  .sel-note {
    padding: 4px 16px 0;
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .sel-note.err {
    color: var(--danger-text);
  }
</style>
