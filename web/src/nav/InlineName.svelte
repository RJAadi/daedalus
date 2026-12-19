<!--
  A name typed in place, in a navigation row: a new notebook's or section's,
  or a rename. It opens focused with the name selected. Enter or leaving the
  field saves; Escape puts it back. An empty name (or the same one) saves
  nothing, unless `allowEmpty` (a page's title, shown as "Untitled page").
  The field starts from `value` and is the user's from then on: a rename
  from elsewhere while it is open doesn't replace what is typed. `oninput`
  hears each change (a new notebook's disc shows the typed initial).
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';

  interface Props {
    value: string;
    /** The field's accessible name, and its placeholder. */
    label: string;
    allowEmpty?: boolean;
    onsave: (text: string) => void;
    oncancel: () => void;
    oninput?: (text: string) => void;
  }

  let { value, label, allowEmpty = false, onsave, oncancel, oninput }: Props = $props();

  /** The name it opened with: what Escape keeps, and what an unchanged save compares with. */
  const initial = untrack(() => value);

  let input: HTMLInputElement;
  let done = false;

  onMount(() => {
    input.focus({ preventScroll: true });
    input.select();
    input.scrollIntoView({ block: 'nearest' });
  });

  function finish(save: boolean) {
    if (done) return;
    done = true;
    const text = input.value.trim();
    if (save && text !== initial.trim() && (text || allowEmpty)) onsave(text);
    else oncancel();
  }

  function onkeydown(e: KeyboardEvent) {
    // The row's own keys (arrows, F2, the menu key) and the list's stay out of the field
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  }
</script>

<input
  bind:this={input}
  class="inline-name"
  type="text"
  value={initial}
  aria-label={label}
  placeholder={label}
  maxlength={200}
  spellcheck="false"
  autocomplete="off"
  {onkeydown}
  oninput={() => oninput?.(input.value)}
  onblur={() => finish(true)}
  onpointerdown={(e) => e.stopPropagation()}
  onclick={(e) => e.stopPropagation()}
/>

<style>
  .inline-name {
    flex: 1 1 auto;
    min-width: 0;
    height: 32px;
    margin: 0 -8px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--shape-sm);
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: -2px;
    background: var(--sheet);
    font: inherit;
    color: var(--md-sys-color-on-surface);
  }

  .inline-name::placeholder {
    color: var(--md-sys-color-on-surface-3);
  }
</style>
