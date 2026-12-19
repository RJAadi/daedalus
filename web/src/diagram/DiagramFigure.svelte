<!--
  A diagram in a box: its SVG preview as a figure (editor/Figure.svelte:
  shown only through <img>, selected with an outline and a corner handle to
  resize it), with a floating pill below it when selected: "Edit" and the
  diagram's menu (Edit; Download .drawio, Download .svg, Download .png;
  Delete diagram), flat, with no submenu. A
  double-click on the picture edits it too. The pill shows while the box has
  focus (and while its menu is open), not while the corner is dragged.

  DiagramView.ts keeps `state` up to date and does what `actions` ask.
-->
<script lang="ts" module>
  import type { DownloadFormat } from './download.ts';

  export interface DiagramFigureActions {
    edit(): void;
    download(format: DownloadFormat): void;
    remove(): void;
    /** A new display width, from the corner handle. */
    resize(width: number): void;
  }
</script>

<script lang="ts">
  import Figure, { type FigureState } from '../editor/Figure.svelte';
  import { DIAGRAM_FAILED } from '../editor/figureWords.ts';
  import Button from '../ui/Button.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';

  interface Props {
    state: FigureState;
    actions: DiagramFigureActions;
  }

  let { state: figure, actions }: Props = $props();

  let more = $state<HTMLButtonElement>();
  let menuOpen = $state(false);

  const entries: MenuEntry[] = [
    { kind: 'item', label: 'Edit', icon: 'edit', onselect: () => actions.edit() },
    { kind: 'separator' },
    { kind: 'item', label: 'Download .drawio', icon: 'download', onselect: () => actions.download('drawio') },
    { kind: 'item', label: 'Download .svg', icon: 'download', onselect: () => actions.download('svg') },
    { kind: 'item', label: 'Download .png', icon: 'download', onselect: () => actions.download('png') },
    { kind: 'separator' },
    { kind: 'item', label: 'Delete diagram', icon: 'delete', danger: true, onselect: () => actions.remove() },
  ];
</script>

<Figure state={figure} icon="schema" failed={DIAGRAM_FAILED} onresize={(width) => actions.resize(width)} onopen={() => actions.edit()}>
  <div class="dg-tools" class:is-open={menuOpen} role="toolbar" aria-label="Diagram">
    <Button variant="tonal" small icon="edit" onclick={() => actions.edit()}>Edit</Button>
    <button
      bind:this={more}
      type="button"
      class="dg-more sl"
      aria-label="Diagram options"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onclick={() => (menuOpen = !menuOpen)}
    >
      <Icon name="more_vert" size={20} />
    </button>
  </div>
</Figure>

{#if menuOpen}
  <Menu anchor={more ?? null} {entries} label="Diagram options" onclose={() => (menuOpen = false)} />
{/if}

<style>
  /* The tools: a pill below the picture's right end, raised (level 2) over whatever follows */
  .dg-tools {
    position: absolute;
    top: calc(100% + 4px);
    right: -6px;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    border-radius: var(--shape-full);
    background: var(--menu-bg);
    box-shadow: var(--elev-2);
    visibility: hidden;
    opacity: 0;
    transform: translateY(-4px);
    transition:
      opacity var(--dur-short4) linear,
      transform var(--dur-short4) var(--ease-standard),
      visibility 0s linear var(--dur-short4);
  }

  :global(.box:focus-within .fig.is-selected:not(.is-sizing)) .dg-tools,
  .dg-tools.is-open {
    visibility: visible;
    opacity: 1;
    transform: none;
    transition:
      opacity var(--dur-short4) linear,
      transform var(--dur-short4) var(--ease-emphasized-decel);
  }

  .dg-more {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background-color: transparent;
    color: var(--md-sys-color-on-surface-variant);
  }

  .dg-more[aria-expanded='true'] {
    --sl: 10%;
  }

  .dg-more:focus-visible {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }
</style>
