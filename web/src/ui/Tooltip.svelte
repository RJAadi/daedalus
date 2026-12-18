<!--
  The app's one tooltip (M3 plain tooltip on the inverse surface), mounted
  once at the root. Any element with `data-tip` shows it: after a short rest of
  the pointer, or at once when it gets keyboard focus. `data-tip-hint` adds a
  shortcut or a note after the label, which then shows in bold
  ("**Hide navigation** · Ctrl+\"). It sits under the element, or above it near
  the bottom of the window, and goes on a press, Escape, a scroll or when the
  pointer leaves. It repeats what the control's name already says, so it is
  hidden from assistive technology (shortcuts are on `aria-keyshortcuts`).
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';

  const DELAY_MS = 450;
  const GAP = 6;
  const EDGE = 8;

  let tip: HTMLDivElement;
  let shown = $state<{ label: string; hint: string | null } | null>(null);
  let on = $state(false);
  let pos = $state({ left: 0, top: 0 });

  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function hide() {
    if (timer) clearTimeout(timer);
    timer = null;
    target = null;
    on = false;
  }

  async function show(el: HTMLElement) {
    const label = el.dataset.tip;
    if (!label || !el.isConnected) return;
    shown = { label, hint: el.dataset.tipHint ?? null };
    await tick();
    if (target !== el) return;
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.max(EDGE, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - EDGE));
    const below = r.bottom + GAP;
    pos = { left, top: below + h > innerHeight - EDGE ? r.top - GAP - h : below };
    on = true;
  }

  function aim(el: HTMLElement | null, delay: number) {
    if (el === target) return;
    hide();
    if (!el) return;
    target = el;
    timer = setTimeout(() => void show(el), delay);
  }

  onMount(() => {
    const tipOf = (node: EventTarget | null) => (node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null);
    const onover = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') aim(tipOf(e.target), DELAY_MS);
    };
    const onfocus = (e: FocusEvent) => {
      const el = tipOf(e.target);
      if (el && el.matches(':focus-visible')) aim(el, 0);
    };
    const onblur = (e: FocusEvent) => {
      if (target && tipOf(e.target) === target) hide();
    };
    const onkey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && on) hide();
    };
    document.addEventListener('pointerover', onover);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', onfocus);
    document.addEventListener('focusout', onblur);
    document.addEventListener('keydown', onkey, true);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', onover);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', onfocus);
      document.removeEventListener('focusout', onblur);
      document.removeEventListener('keydown', onkey, true);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  });
</script>

<div bind:this={tip} class="tip" class:is-on={on} aria-hidden="true" style:left="{pos.left}px" style:top="{pos.top}px">
  {#if shown}
    {#if shown.hint}<b>{shown.label}</b> · {shown.hint}{:else}{shown.label}{/if}
  {/if}
</div>

<style>
  .tip {
    position: fixed;
    z-index: 100;
    padding: 6px 10px;
    border-radius: var(--shape-sm);
    background: var(--md-sys-color-inverse-surface);
    color: var(--md-sys-color-inverse-on-surface);
    font: 400 12px/16px var(--font-ui);
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--dur-short2) linear;
  }

  .tip.is-on {
    opacity: 1;
  }

  .tip b {
    font-weight: 600;
  }
</style>
