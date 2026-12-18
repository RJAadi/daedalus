<!--
  The link field: opened from the format bar's Link button or Mod-k, under
  the selection. It takes an address (a bare one gets https://, an email
  address mailto:) and refuses anything that isn't an http, https or mailto
  link, saying so under the field. Enter or Apply links the text; "Remove
  link" takes an existing link off. Escape or a press outside closes it
  without a change, and focus goes back to the text.
-->
<script lang="ts">
  import Button from '../ui/Button.svelte';
  import Popover from '../ui/Popover.svelte';
  import TextField from '../ui/TextField.svelte';
  import { hrefFromInput } from './commands.ts';

  interface Props {
    /** Where it hangs from: the selection. */
    anchor: HTMLElement;
    /** Where focus goes back to: the box's text. */
    opener: HTMLElement;
    /** The link being changed, or '' for a new one. */
    href: string;
    onapply: (href: string) => void;
    onremove: () => void;
    onclose: () => void;
  }

  let { anchor, opener, href, onapply, onremove, onclose }: Props = $props();

  const REFUSED_LINK = 'Use an http, https or mailto address.';

  /** The field's text once it is typed in (until then, the link as it is). */
  let text = $state<string | null>(null);
  let open = true;

  const check = (t: string) => (hrefFromInput(t) ? null : REFUSED_LINK);

  function apply(t: string) {
    // Leaving the field as the panel closes is not an Apply
    if (!open) return;
    const next = hrefFromInput(t);
    if (!next) return;
    open = false;
    onapply(next);
  }

  function close() {
    open = false;
    onclose();
  }
</script>

<Popover {anchor} {opener} label="Link" width={360} onclose={close}>
  <div class="link-pop">
    <TextField
      label="Link"
      value={href}
      type="url"
      inputmode="url"
      placeholder="https://"
      autofocus
      {check}
      oninput={(t) => (text = t)}
      onsave={apply}
    />
    <div class="link-actions">
      {#if href}
        <!-- A press here doesn't leave the field first (leaving it would apply what was typed) -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span onmousedown={(e) => e.preventDefault()}>
          <Button
            variant="text"
            small
            onclick={() => {
              open = false;
              onremove();
            }}>Remove link</Button
          >
        </span>
      {/if}
      <span class="grow"></span>
      <!-- Pressing Apply leaves the field, which checks the text (and applies it when it is a link) -->
      <Button variant="filled" small onclick={() => apply(text ?? href)}>Apply</Button>
    </div>
  </div>
</Popover>

<style>
  .link-pop {
    display: flex;
    flex-direction: column;
    gap: 12px;
    /* The field's floating label sits on the panel's surface */
    --tf-bg: var(--menu-bg);
  }

  .link-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }

  .grow {
    flex: 1 1 auto;
  }
</style>
