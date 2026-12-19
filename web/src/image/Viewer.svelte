<!--
  An image full size, over the page: a dialog that fills the window but its
  margin, its bar naming the image and its size, the image on a tonal stage
  below. The image shows at its own size, or fitted to the stage when it is
  larger; then a press on it shows its actual size, scrolled so the point
  pressed stays under the pointer (the bar's button: scrolled to its
  middle), and a press goes back. Escape, Close or a press outside closes it, and focus goes back to
  where it was (the box). An image that can't be fetched says so in its place.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { IMAGE_FAILED } from '../editor/figureWords.ts';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';

  interface Props {
    src: string;
    /** The image's name (its alt text). */
    alt: string;
    onclose: () => void;
  }

  let { src, alt, onclose }: Props = $props();

  /** The room kept around the image on the stage. */
  const MARGIN = 24;

  let stage: HTMLDivElement;
  /** The image's own size, once it has loaded. */
  let natural = $state<{ w: number; h: number } | null>(null);
  let roomW = $state(0);
  let roomH = $state(0);
  /** At its actual size rather than fitted (only when it is larger than the stage). */
  let actual = $state(false);
  let broken = $state(false);

  /** How much it is scaled down to fit the stage (1: it fits as it is). */
  const fit = $derived(natural ? Math.min(1, Math.max(0, roomW - 2 * MARGIN) / natural.w, Math.max(0, roomH - 2 * MARGIN) / natural.h) : 1);
  const larger = $derived(fit < 1);
  const zoomed = $derived(actual && larger);
  const zoomLabel = $derived(zoomed ? 'Fit to window' : 'Actual size');
  /** The size it shows at: its own, or fitted. */
  const size = $derived(natural ? (zoomed ? natural : { w: Math.round(natural.w * fit), h: Math.round(natural.h * fit) }) : null);

  function loaded(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    natural = { w: img.naturalWidth, h: img.naturalHeight };
  }

  /**
   * Fit ↔ actual size; from a press on the image, the point pressed stays under the pointer, and from the bar's
   * button the middle of the image is in the middle of the stage.
   */
  async function zoom(at?: MouseEvent) {
    if (!larger) return;
    const img = at?.currentTarget as HTMLElement | undefined;
    const box = img?.getBoundingClientRect();
    actual = !actual;
    if (!actual || !natural) return;
    await tick();
    if (!at || !box) {
      stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
      return;
    }
    const fx = (at.clientX - box.left) / box.width;
    const fy = (at.clientY - box.top) / box.height;
    const room = stage.getBoundingClientRect();
    stage.scrollLeft = MARGIN + fx * natural.w - (at.clientX - room.left);
    stage.scrollTop = MARGIN + fy * natural.h - (at.clientY - room.top);
  }
</script>

<Dialog label={alt} fill {onclose}>
  <div class="iv">
    <div class="iv-bar">
      <p class="iv-name">{alt}</p>
      {#if natural}
        <p class="iv-size">{natural.w} × {natural.h}</p>
      {/if}
      <span class="iv-gap"></span>
      {#if larger}
        <IconButton size="sm" icon={zoomed ? 'zoom_out' : 'zoom_in'} ariaLabel={zoomLabel} tip={zoomLabel} onclick={() => void zoom()} />
      {/if}
      <IconButton size="sm" icon="close" ariaLabel="Close" tip="Close" tipHint="Esc" onclick={onclose} />
    </div>
    <div bind:this={stage} class="iv-stage" class:is-zoomed={zoomed} bind:clientWidth={roomW} bind:clientHeight={roomH}>
      {#if broken}
        <p class="iv-broken" role="status">
          <Icon name="image" size={32} />
          {IMAGE_FAILED}
        </p>
      {:else}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <img
          class="iv-img"
          class:is-ready={!!size}
          class:can-zoom={larger}
          {src}
          {alt}
          draggable="false"
          style:width={size ? `${size.w}px` : null}
          style:height={size ? `${size.h}px` : null}
          onload={loaded}
          onerror={() => (broken = true)}
          onclick={(e) => void zoom(e)}
        />
      {/if}
    </div>
  </div>
</Dialog>

<style>
  .iv {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
  }

  .iv-bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 8px 8px 24px;
  }

  .iv-name {
    overflow: hidden;
    margin: 0;
    font: 500 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .iv-size {
    flex: none;
    margin: 0;
    font: 400 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    font-variant-numeric: tabular-nums;
  }

  .iv-gap {
    flex: 1 1 auto;
  }

  /* The stage: a tonal surface under the bar, to the dialog's edges; the image fitted in it, or at its actual size scrolling */
  .iv-stage {
    display: grid;
    flex: 1 1 auto;
    min-height: 0;
    place-items: safe center;
    overflow: hidden;
    padding: 24px;
    background: var(--md-sys-color-surface-container);
  }

  .iv-stage.is-zoomed {
    overflow: auto;
  }

  .iv-img {
    display: block;
    max-width: none;
    border-radius: var(--shape-xs);
    /* Out of sight until it is sized: a large one never shows at its own size first */
    visibility: hidden;
  }

  .iv-img.is-ready {
    visibility: visible;
  }

  .iv-img.can-zoom {
    cursor: zoom-in;
  }

  .is-zoomed .iv-img {
    cursor: zoom-out;
  }

  .iv-broken {
    display: grid;
    justify-items: center;
    gap: 12px;
    margin: 0;
    font: 400 16px/24px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }
</style>
