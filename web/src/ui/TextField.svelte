<!--
  M3 outlined text field with a floating label. It saves as you go: `onsave`
  gets the text when it changes and Enter is pressed (focus stays) or the
  field is left. `check` can refuse a text: it stays in the field with the
  reason under it, nothing is saved, and the reason goes as soon as the text
  changes. Escape puts back the saved text and clears a refusal, keeping focus
  (and goes no further); with nothing changed it is left to the surface around
  it (a sheet or dialog closes). `error` replaces the supporting text and
  outlines the field in the danger colour. The label's backdrop is `--tf-bg`,
  the colour of the surface it sits on.
-->
<script lang="ts">
  interface Props {
    label: string;
    value: string;
    onsave: (text: string) => void;
    /** Why a text can't be saved (it stays in the field with this under it), or null when it can. */
    check?: (text: string) => string | null;
    /** Every keystroke, for a form that needs the text as it is typed (a dialog's Create button). */
    oninput?: (text: string) => void;
    type?: 'text' | 'number' | 'url' | 'password';
    /** For a password: `current-password` or `new-password`, so the browser offers the right thing. */
    autocomplete?: 'current-password' | 'new-password' | 'off';
    placeholder?: string;
    maxlength?: number;
    /** A hint under the field. */
    supporting?: string;
    error?: string | null;
    /** For a number: step, as the input takes it. */
    step?: number | 'any';
    inputmode?: 'text' | 'decimal' | 'numeric' | 'url';
    autofocus?: boolean;
    el?: HTMLInputElement;
  }

  let {
    label,
    value,
    onsave,
    check,
    oninput,
    type = 'text',
    placeholder,
    maxlength,
    supporting,
    error = null,
    step,
    inputmode,
    autocomplete,
    autofocus = false,
    el = $bindable(),
  }: Props = $props();

  const uid = $props.id();
  let text = $state('');
  let focused = $state(false);
  /** Why the text in the field was refused; it stays until the text changes. */
  let refusal = $state<string | null>(null);
  /** The text last handed to `onsave` while in the field, so leaving doesn't send it twice. */
  let sent: string | null = null;

  // Follows the saved value, except while it is being typed in or a refused text is waiting to be fixed
  $effect(() => {
    if (!focused && !refusal) text = value;
  });

  function save() {
    if (text === value || text === sent) return;
    const problem = check?.(text) ?? null;
    if (problem) {
      refusal = problem;
      return;
    }
    sent = text;
    onsave(text);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      save();
    } else if (e.key === 'Escape' && (text !== value || refusal)) {
      // Back to the saved text, staying in the field; a second Escape goes on to the surface around it
      e.preventDefault();
      e.stopPropagation();
      text = value;
      refusal = null;
    }
  }

  // A listener on the field itself, not delegated to the root: a dialog's or sheet's own Escape listener sits
  // between them, and the field has to answer first
  function keys(node: HTMLInputElement) {
    node.addEventListener('keydown', onkeydown);
    return { destroy: () => node.removeEventListener('keydown', onkeydown) };
  }

  // The text as typed, always a string (a bound number input would hand over a number)
  function oninputText(e: Event) {
    text = (e.currentTarget as HTMLInputElement).value;
    refusal = null;
    oninput?.(text);
  }

  const shownError = $derived(refusal ?? error);
  const note = $derived(shownError ?? supporting ?? null);
</script>

<div class="tf" class:filled={text !== '' || !!placeholder} class:has-error={!!shownError}>
  <input
    bind:this={el}
    value={text}
    id="tf-{uid}"
    {type}
    {placeholder}
    {maxlength}
    {step}
    {inputmode}
    {autocomplete}
    aria-invalid={shownError ? 'true' : undefined}
    aria-describedby={note ? `tf-note-${uid}` : undefined}
    data-autofocus={autofocus || undefined}
    onfocus={() => {
      focused = true;
      sent = null;
    }}
    onblur={() => {
      save();
      focused = false;
    }}
    oninput={oninputText}
    use:keys
  />
  <label for="tf-{uid}">{label}</label>
  {#if note}<span class="tf-note" id="tf-note-{uid}" class:err={!!shownError}>{note}</span>{/if}
</div>

<style>
  .tf {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  input {
    width: 100%;
    height: 56px;
    padding: 0 16px;
    border: 1px solid var(--md-sys-color-outline-strong);
    border-radius: var(--shape-xs);
    background: transparent;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    outline: 0;
  }

  input[type='number'] {
    font-variant-numeric: tabular-nums;
  }

  input::placeholder {
    color: var(--md-sys-color-on-surface-3);
  }

  input:hover {
    border-color: var(--md-sys-color-on-surface);
  }

  input:focus {
    border-color: var(--md-sys-color-primary);
    box-shadow: inset 0 0 0 1px var(--md-sys-color-primary);
  }

  label {
    position: absolute;
    top: 16px;
    left: 12px;
    max-width: calc(100% - 24px);
    padding: 0 4px;
    overflow: hidden;
    background: var(--tf-bg, var(--sheet));
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: nowrap;
    text-overflow: ellipsis;
    pointer-events: none;
    transform-origin: left top;
    transition:
      transform var(--dur-short4) var(--ease-standard),
      color var(--dur-short4) linear;
  }

  /* Floated onto the outline once there is text (or a hint), or the field has focus */
  .filled label,
  .tf:focus-within label {
    transform: translateY(-24px) scale(0.75);
  }

  .tf:focus-within label {
    color: var(--md-sys-color-primary);
  }

  .has-error input,
  .has-error input:focus {
    border-color: var(--danger-text);
    box-shadow: inset 0 0 0 1px var(--danger-text);
  }

  .has-error label,
  .has-error:focus-within label {
    color: var(--danger-text);
  }

  .tf-note {
    padding: 4px 16px 0;
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .tf-note.err {
    color: var(--danger-text);
  }

  :global(:root[data-motion='reduced']) label {
    transition: none;
  }
</style>
