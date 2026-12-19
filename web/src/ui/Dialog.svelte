<!--
  M3 dialog: a modal box on a scrim. It takes focus on its [data-autofocus]
  control (else its first control), keeps Tab and Shift+Tab inside, closes on
  Escape or a press on the scrim, and gives focus back to whatever had it
  before it opened. Rendered at the end of <body>, so no page, scroll area or
  transform can clip or offset it; its keys never reach the page behind it.
-->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { trapTab } from './focus.ts';

  interface Props {
    /** The accessible name, when no heading names it (else `labelledby`). */
    label?: string;
    labelledby?: string;
    describedby?: string;
    /** `alertdialog` for a question that needs an answer, such as a confirm. */
    role?: 'dialog' | 'alertdialog';
    reduced?: boolean;
    /** The box's width; it never grows past the window. */
    width?: number;
    /** The whole window but its 24 px margin, with nothing around the content (the diagram editor). */
    fill?: boolean;
    onclose: () => void;
    children: Snippet;
  }

  let { label, labelledby, describedby, role = 'dialog', reduced = false, width = 420, fill = false, onclose, children }: Props = $props();

  const CONTROLS =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  let box: HTMLDivElement;

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  const controls = () => Array.from(box.querySelectorAll<HTMLElement>(CONTROLS));

  onMount(() => {
    const invoker = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (box.querySelector<HTMLElement>('[data-autofocus]') ?? controls()[0] ?? box).focus({ preventScroll: true });

    // On the box itself, not delegated to the document, so Escape stops here. Other keys go on (the
    // app's shortcuts ignore keys from inside a dialog), so controls in it keep their own handlers.
    const onkeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onclose();
      } else {
        trapTab(e, box, CONTROLS);
      }
    };
    box.addEventListener('keydown', onkeydown);

    return () => {
      box.removeEventListener('keydown', onkeydown);
      // Back to the invoker, unless the dialog's answer sent focus somewhere on purpose
      const active = document.activeElement;
      const lost = !active || active === document.body || box.contains(active);
      if (lost && invoker?.isConnected) invoker.focus({ preventScroll: true });
    };
  });
</script>

<!-- The hidden placeholder keeps this component's place while the dialog lives at the end of <body> -->
<div class="portal-home" hidden>
  <div class="dialog" class:reduced use:portal>
    <div class="dialog-scrim" role="presentation" onclick={onclose}></div>
    <div
      bind:this={box}
      class="dialog-box"
      class:is-fill={fill}
      {role}
      aria-modal="true"
      aria-label={label}
      aria-labelledby={labelledby}
      aria-describedby={describedby}
      tabindex="-1"
      style:width={fill ? null : `min(${width}px, 100%)`}
    >
      {@render children()}
    </div>
  </div>
</div>

<style>
  .dialog {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: grid;
    place-items: center;
    padding: 24px;
  }

  .dialog-scrim {
    position: absolute;
    inset: 0;
    background: var(--md-sys-color-scrim);
    animation: dialog-fade var(--dur-medium2) linear;
  }

  .dialog-box {
    position: relative;
    max-height: 100%;
    overflow-y: auto;
    padding: 24px;
    border-radius: var(--shape-xl);
    background: var(--menu-bg);
    color: var(--md-sys-color-on-surface);
    box-shadow: var(--elev-5);
    /* Primary text that reads at AA on this lighter surface (theme/roles.ts raisedPrimary) */
    --md-sys-color-primary: var(--primary-raised);
    outline: 0;
    animation: dialog-in var(--dur-medium2) var(--ease-emphasized-decel);
  }

  /* A whole app inside (the diagram editor): a tighter corner, so its own square chrome isn't cut */
  .dialog-box.is-fill {
    width: 100%;
    height: 100%;
    padding: 0;
    overflow: hidden;
    border-radius: var(--shape-lg);
  }

  .reduced .dialog-scrim,
  .reduced .dialog-box {
    animation-duration: 1ms;
  }

  @keyframes dialog-fade {
    from {
      opacity: 0;
    }
  }

  @keyframes dialog-in {
    from {
      opacity: 0;
      transform: scale(0.94);
    }
  }
</style>
